#!/usr/bin/env python3
"""hledger web interface backend — fully in-memory, no disk writes for journal data."""

import json
import os
import re
import uuid
from datetime import datetime


from flask import Flask, jsonify, render_template, request, session

app = Flask(__name__)
app.secret_key = os.urandom(24).hex()

# In-memory per-session journal storage: {sid: {"content": str, "append_buffer": [str], "path": str, "accounts": dict, "settings": dict}}
_session_data = {}

DEMO_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "demo")
DEMO_PATH = os.path.join(DEMO_DIR, "service_industry.journal")

with open(DEMO_PATH) as f:
    _demo_content = f.read()

DEMO_NAME = "demo/service_industry.journal"

RATES_TO_USD = {
    "USD": 1.0,
    "JPY": 0.0067,
    "EUR": 1.08,
    "GBP": 1.26,
}

_currency_info_cache = None


def _get_sid():
    """Get or create the current session ID (server-side key, not Flask session cookie)."""
    if "sid" not in session:
        session["sid"] = uuid.uuid4().hex
    sid = session["sid"]
    if sid not in _session_data:
        _session_data[sid] = {
            "content": _demo_content,
            "append_buffer": [],
            "path": DEMO_NAME,
            "accounts": {},
            "settings": {"currencies": [], "rates": {}},
        }
    return sid


def get_journal_content():
    """Get the current session's journal content, including appended entries."""
    sid = _get_sid()
    data = _session_data[sid]
    if data["append_buffer"]:
        return data["content"] + "\n" + "\n".join(data["append_buffer"])
    return data["content"]


def set_journal_content(content):
    """Replace the current session's journal content (in-memory, no disk write)."""
    sid = _get_sid()
    _session_data[sid]["content"] = content
    _session_data[sid]["append_buffer"] = []
    _session_data[sid]["path"] = "uploaded"


def append_to_journal(text):
    """Buffer a transaction line to append to the session's journal content."""
    sid = _get_sid()
    _session_data[sid]["append_buffer"].append(text)





def parse_aliases(content):
    aliases = {}
    for line in content.split("\n"):
        line = line.strip()
        m = re.match(r"^alias\s+(\S+)\s*=\s*(.+)", line)
        if m:
            aliases[m.group(1)] = m.group(2).strip()
    return aliases


def parse_amount(amt_str):
    match = re.search(r"-?[\d.]+", amt_str.replace(",", ""))
    if match:
        return float(match.group(0))
    return 0.0


def parse_journal_entries(content=None, limit=None, offset=0, date_from=None,
                          date_to=None, sort_by=None, sort_dir="desc", account=None):
    """Parse transactions from journal content string."""
    if content is None:
        content = get_journal_content()

    aliases = parse_aliases(content)

    entries = []
    txn_date_re = re.compile(r"(\d{4}[-/]\d{2}[-/]\d{2})\s+(?:\((\d+)\)\s+)?(.*)")
    current = None

    for line in content.split("\n"):
        stripped = line.strip()

        # Skip blank lines, comments, directives
        if not stripped or stripped.startswith(";") or stripped.startswith("P ") or \
           stripped.startswith("alias") or stripped.startswith("include") or \
           stripped.startswith("decimal") or stripped.startswith("commodity") or \
           "==" in stripped or stripped.startswith("---") or stripped.startswith("~"):
            continue

        m = txn_date_re.match(stripped)
        if m:
            # Finalize previous transaction
            if current is not None:
                entries.append(current)
            current = {
                "date": m.group(1).replace("/", "-"),
                "id": m.group(2) or "",
                "description": (m.group(3) or "").strip().split(";")[0].strip(),
                "postings": [],
            }
            continue

        # Only process posting lines (indented with space/tab) within a transaction
        if current is not None and line[0] in ' \t':
            # Strip inline comments before parsing
            if ";" in stripped:
                stripped = stripped.split(";")[0].rstrip()
            if not stripped:
                continue
            # Find amount at end of line (handles multi-word account names)
            amt_match = re.search(r"\s+((?:\$|\w{3})?-?[\d,]+\.?\d*(?:\s+\w[\w.]*)?)\s*$", stripped)
            if amt_match:
                amt_str = amt_match.group(1)
                acct_name = stripped[:amt_match.start()].strip()
                acct = aliases.get(acct_name, acct_name)
                current["postings"].append({"account": acct, "amount": amt_str})

    if current is not None:
        entries.append(current)

    # Filter by date range
    if date_from or date_to:
        filtered = []
        for e in entries:
            if date_from and e["date"] < date_from:
                continue
            if date_to and e["date"] > date_to:
                continue
            filtered.append(e)
        entries = filtered

    # Filter by account (match any posting)
    if account:
        acc_lower = account.lower()
        filtered = []
        for e in entries:
            for p in e["postings"]:
                pa = p["account"].lower()
                if pa == acc_lower or pa.startswith(acc_lower + ":"):
                    filtered.append(e)
                    break
        entries = filtered

        # Reorder postings so the matched account is first (for register display)
        for e in entries:
            for i, p in enumerate(e["postings"]):
                pa = p["account"].lower()
                if pa == acc_lower or pa.startswith(acc_lower + ":"):
                    e["postings"].insert(0, e["postings"].pop(i))
                    break

    # Reformat all posting amounts for consistency
    for e in entries:
        for p in e["postings"]:
            p["amount"] = reformat_amount(p["amount"])

    # Sort
    if sort_by:
        def sort_key(e):
            if sort_by == "date":
                return e["date"]
            elif sort_by == "id":
                return int(e["id"]) if e["id"] else 0
            elif sort_by == "description":
                return e["description"].lower()
            elif sort_by == "to":
                return e["postings"][0]["account"].lower() if e["postings"] else ""
            elif sort_by == "from":
                return e["postings"][1]["account"].lower() if len(e["postings"]) > 1 else ""
            elif sort_by == "amount":
                return parse_amount(e["postings"][0]["amount"]) if e["postings"] else 0
            return ""
        entries.sort(key=sort_key, reverse=(sort_dir == "desc"))
    else:
        entries.reverse()  # Most recent first by default

    total = len(entries)
    if limit:
        return entries[offset:offset + limit], total
    return entries[offset:], total


def get_next_id():
    """Get the next sequential transaction ID from the journal."""
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)
    ids = [int(e["id"]) for e in entries if e["id"]]
    return max(ids) + 1 if ids else 1001


def get_accounts():
    """Get all unique accounts from the journal."""
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)
    accounts = set()
    for e in entries:
        for p in e["postings"]:
            accounts.add(p["account"])
    # Also scan for account directives
    for m in re.finditer(r'^account\s+(.+)$', content, re.MULTILINE):
        accounts.add(m.group(1).strip())
    return sorted(accounts)


def get_commodities():
    content = get_journal_content()

    symbols = set()

    # Commodity directives: commodity [AMOUNT] SYMBOL
    for m in re.finditer(r'^commodity\s+(?:\d+(?:\.\d+)?\s+)?([A-Z$]\w*)', content, re.MULTILINE):
        sym = m.group(1)
        if not sym.replace('.', '').replace(',', '').isdigit():
            symbols.add(sym)

    # Amount patterns from posting lines (same regex as parse_journal_entries)
    amt_re = re.compile(r'\s+((?:\$|\w{3})-?[\d,]+\.?\d*(?:\s+\w[\w.]*)?)\s*$', re.MULTILINE)
    for m in amt_re.finditer(content):
        amt = m.group(1)
        if amt.startswith('$'):
            symbols.add('$')
        else:
            prefix_m = re.match(r'^([A-Z]{3})-?\d', amt)
            if prefix_m:
                symbols.add(prefix_m.group(1))
            suffix_m = re.search(r'\b([A-Z]{3})$', amt)
            if suffix_m:
                symbols.add(suffix_m.group(1))

    return sorted(symbols)


def parse_journal_rates(content=None):
    """Parse P (price) directives from journal to get exchange rates.
    Returns dict mapping target currency -> latest rate (1 USD = rate CUR)."""
    if content is None:
        content = get_journal_content()
    rates = {}
    p_re = re.compile(r"^P\s+(\d{4}[-/]\d{2}[-/]\d{2})\s+(\w{3})\s+([\d.]+)\s+(\w{3})")
    for line in content.split("\n"):
        m = p_re.match(line.strip())
        if m and m.group(2) == "USD":
            target = m.group(4)
            rate = float(m.group(3))
            rates[target] = rate
    return rates


def extract_currency(amt_str):
    """Extract currency code from a (possibly reformatted) amount string."""
    s = amt_str.strip()
    if not s:
        return ""
    if s[0] == '$':
        return '$'
    parts = s.split()
    if len(parts) >= 2:
        candidate = parts[-1]
        if re.match(r'^[A-Z$]{1,3}$', candidate):
            return candidate
    return ""


def compute_balances(account=None):
    """Compute per-account, per-currency net balances from journal entries.
    Returns dict: {account_name: {currency: numeric_total}}"""
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)

    balances = {}

    for e in entries:
        for p in e["postings"]:
            acct = p["account"]
            if account:
                acc_lower = acct.lower()
                query_lower = account.lower()
                if acc_lower != query_lower and not acc_lower.startswith(query_lower + ":"):
                    continue
            amt = parse_amount(p["amount"])
            cur = extract_currency(p["amount"])
            if acct not in balances:
                balances[acct] = {}
            balances[acct][cur] = balances[acct].get(cur, 0) + amt

    return balances


def get_currency_info():
    global _currency_info_cache
    if _currency_info_cache is not None:
        return _currency_info_cache
    comms = get_commodities()
    info = {"commodities": comms, "single": comms if len(comms) == 1 else None}
    _currency_info_cache = info
    return info


def reformat_amount(amt_str):
    m = re.match(r"^(-?[\d,.]+)\s+([A-Z]+)$", amt_str.strip())
    if not m:
        m = re.match(r"^([A-Z]+)\s*(-?[\d,.]+)$", amt_str.strip())
        if not m:
            m = re.match(r"^([A-Z]+)(-?[\d,.]+)$", amt_str.strip())
    if m:
        if m.group(1).replace("-", "").replace(".", "").replace(",", "").isdigit():
            num_str, cur = m.group(1), m.group(2)
        else:
            num_str, cur = m.group(2), m.group(1)
        num = float(num_str.replace(",", ""))
        cinfo = get_currency_info()
        if cinfo["single"]:
            single_cur = cinfo["single"][0]
            if single_cur == "JPY" or cur == "JPY":
                return f"{int(num)}"
            return f"{num:.2f}"
        if cur == "JPY":
            return f"{int(num)} {cur}"
        return f"{num:.2f} {cur}"
    return amt_str.strip()


def convert_amount(amt_str, to_currency):
    """Convert an amount string to a target currency (via USD)."""
    if not to_currency or to_currency == "mix":
        return reformat_amount(amt_str)
    m = re.match(r"([-]?[\d,.]+)\s+([A-Z]+)", amt_str)
    if not m:
        m = re.match(r"([A-Z]+)\s*([-]?[\d,.]+)", amt_str)
    if m:
        a, b = m.groups()
        if a.replace("-", "").replace(".", "").replace(",", "").isdigit():
            num_str, from_cur = a, b
        else:
            num_str, from_cur = b, a
        num = float(num_str.replace(",", ""))
        if from_cur == to_currency:
            return reformat_amount(amt_str)
        usd_val = num * RATES_TO_USD.get(from_cur, 1.0)
        target_val = usd_val / RATES_TO_USD.get(to_currency, 1.0)
        if to_currency == "JPY":
            return f"{int(round(target_val))} {to_currency}"
        return f"{target_val:.2f} {to_currency}"
    return reformat_amount(amt_str)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/history")
def history_page():
    return render_template("index.html", page="history")


@app.route("/api/journals")
def api_journals():
    sid = _get_sid()
    return jsonify({
        "journals": [{"path": DEMO_NAME, "name": "demo/service_industry.journal"}],
        "current": _session_data[sid]["path"],
    })


@app.route("/api/journal", methods=["POST"])
def api_switch_journal():
    """Switch the active journal (from known paths or uploaded)."""
    global _currency_info_cache
    data = request.json
    path = data.get("path", "")
    if path == DEMO_NAME:
        set_journal_content(_demo_content)
        _currency_info_cache = None
        return jsonify({"status": "ok", "path": path})
    return jsonify({"error": "Journal not found"}), 404


@app.route("/api/journal/content", methods=["POST"])
def api_journal_content():
    """Receive journal text content from the browser (FileReader -> POST body).
    Stores it in the current session — no disk write."""
    global _currency_info_cache
    data = request.json
    content = data.get("content", "")
    if not content:
        return jsonify({"error": "No content provided"}), 400
    set_journal_content(content)
    _currency_info_cache = None
    return jsonify({"status": "ok"})


@app.route("/api/next-id")
def api_next_id():
    return jsonify({"id": get_next_id()})


@app.route("/api/accounts")
def api_accounts():
    return jsonify({"accounts": get_accounts()})


@app.route("/api/commodities")
def api_commodities():
    return jsonify({"commodities": get_commodities()})


@app.route("/api/entry", methods=["POST"])
def api_add_entry():
    data = request.json
    txn_id = data.get("id")
    date = data.get("date")
    notes = data.get("notes", "")
    amount = data.get("amount")
    currency = data.get("currency", "USD")
    from_account = data.get("from")
    to_account = data.get("to")

    if not all([date, amount, from_account, to_account]):
        return jsonify({"error": "Missing required fields"}), 400

    raw_amt = float(amount)
    amt = abs(raw_amt)
    single_info = get_currency_info()
    if single_info["single"]:
        single_cur = single_info["single"][0]
        if single_cur == "JPY":
            from_amt = f"{-int(amt)}"
            to_amt = f"{int(amt)}"
        else:
            from_amt = f"{-amt:.2f}"
            to_amt = f"{amt:.2f}"
    else:
        if currency == "JPY":
            from_amt = f"{-int(amt)} {currency}"
            to_amt = f"{int(amt)} {currency}"
        else:
            from_amt = f"{-amt:.2f} {currency}"
            to_amt = f"{amt:.2f} {currency}"

    notes_part = f" {notes}" if notes else ""
    id_part = f"({txn_id})" if txn_id else ""

    entry = f"\n{date} {id_part}{notes_part}\n"
    entry += f"    {from_account}  {from_amt}\n"
    entry += f"    {to_account}  {to_amt}\n"

    append_to_journal(entry)

    return jsonify({"status": "ok", "id": txn_id})


@app.route("/api/recent")
def api_recent():
    """Get most recent N transactions."""
    limit = request.args.get("limit", 15, type=int)
    offset = request.args.get("offset", 0, type=int)
    content = get_journal_content()
    entries, total = parse_journal_entries(content=content, limit=limit, offset=offset)
    return jsonify({"entries": entries, "total": total, "has_more": offset + limit < total})


@app.route("/api/transactions")
def api_transactions():
    """Get transactions with pagination and date filtering."""
    limit = request.args.get("limit", 100, type=int)
    offset = request.args.get("offset", 0, type=int)
    date_from = request.args.get("date_from")
    date_to = request.args.get("date_to")
    timeframe = request.args.get("timeframe")
    sort_by = request.args.get("sort_by")
    sort_dir = request.args.get("sort_dir", "desc")

    # Handle predefined timeframes
    from datetime import datetime, timedelta
    today = datetime.now()

    if timeframe == "month":
        date_from = today.replace(day=1).strftime("%Y-%m-%d")
    elif timeframe == "year":
        date_from = today.replace(month=1, day=1).strftime("%Y-%m-%d")
    elif timeframe == "5year":
        date_from = (today - timedelta(days=365*5)).strftime("%Y-%m-%d")
    # "lifetime" uses no filter

    content = get_journal_content()
    entries, total = parse_journal_entries(
        content=content, limit=limit, offset=offset, date_from=date_from, date_to=date_to,
        sort_by=sort_by, sort_dir=sort_dir
    )
    return jsonify({
        "entries": entries,
        "total": total,
        "has_more": offset + limit < total,
    })


@app.route("/api/currency-info")
def api_currency_info():
    return jsonify(get_currency_info())


@app.route("/api/rates")
def api_rates():
    return jsonify({"rates": RATES_TO_USD})


def _fmt_bal(curs, single, display_currency=""):
    """Format a per-currency balance dict into a display string."""
    parts = []
    for cur, amt in sorted(curs.items()):
        if abs(amt) < 0.001:
            continue
        dc = display_currency if display_currency and display_currency != "mix" else cur
        if single:
            sc = single[0]
            if sc == "JPY":
                parts.append(f"{int(amt)}")
            elif sc == "$":
                parts.append(f"${amt:.2f}")
            else:
                parts.append(f"{amt:.2f}")
        elif dc == "$":
            parts.append(f"${amt:.2f}")
        elif dc == "JPY":
            parts.append(f"{int(amt)} {dc}")
        elif dc:
            parts.append(f"{amt:.2f} {dc}")
        else:
            parts.append(f"{amt:.2f}")
    return ", ".join(parts) if parts else ""


@app.route("/api/accounts-tree")
def api_accounts_tree():
    """Get accounts as a hierarchical tree."""
    all_accounts = get_accounts()
    display_currency = request.args.get("display_currency", "")

    balances = compute_balances()
    cinfo = get_currency_info()
    single = cinfo["single"]

    bal_map = {}
    for acct, curs in balances.items():
        bal_map[acct] = _fmt_bal(curs, single, display_currency)

    # Build hierarchical tree
    root = {}
    for acc in all_accounts:
        parts = acc.split(":")
        current = root
        for i, part in enumerate(parts):
            full = ":".join(parts[:i + 1])
            if part not in current:
                current[part] = {"full_name": full, "balance": bal_map.get(full, ""), "children": {}}
            current = current[part]["children"]

    return jsonify({"tree": root})


@app.route("/api/account-balance")
def api_account_balance():
    """Get balance for a specific account with totals."""
    account = request.args.get("account", "")
    display_currency = request.args.get("display_currency", "")

    query = account if account else None
    balances = compute_balances(account=query)
    cinfo = get_currency_info()
    single = cinfo["single"]

    def is_child(acct):
        if not query:
            return ":" in acct
        if acct == query:
            return True
        rest = acct[len(query) + 1:] if acct.startswith(query + ":") else None
        return rest is not None and ":" not in rest

    results = []
    for acct, curs in sorted(balances.items()):
        if not is_child(acct):
            continue
        bal_str = _fmt_bal(curs, single, display_currency)
        results.append({"account": acct, "balance": bal_str})

    # Calculate totals per currency
    totals_map = {}
    for r in results:
        amt = abs(parse_amount(r["balance"]))
        cur_match = re.search(r"[A-Z]{3}", r["balance"])
        cur = cur_match.group(0) if cur_match else ""
        if display_currency and display_currency != "mix":
            cur = display_currency
        totals_map[cur] = totals_map.get(cur, 0) + amt

    total_parts = []
    for cur, amt in sorted(totals_map.items()):
        if amt == 0:
            continue
        if not cur:
            total_parts.append(f"{amt:.2f}")
        elif cur == "JPY":
            total_parts.append(f"{int(amt)} {cur}")
        else:
            total_parts.append(f"{amt:.2f} {cur}")
    total_str = ", ".join(total_parts) if total_parts else ""

    # Calculate debits/credits
    debits = {}
    credits = {}
    for r in results:
        amt = parse_amount(r["balance"])
        cur_match = re.search(r"[A-Z]{3}", r["balance"])
        cur = cur_match.group(0) if cur_match else ""
        if display_currency and display_currency != "mix":
            cur = display_currency
        key = cur or "total"
        if amt > 0:
            debits[key] = debits.get(key, 0) + amt
        elif amt < 0:
            credits[key] = credits.get(key, 0) + abs(amt)

    def fmt_amt(v, k):
        if not k:
            return f"{v:.2f}"
        if k == "JPY":
            return f"{int(v)} {k}"
        return f"{v:.2f} {k}"

    # Sort by account type for All Accounts view
    if not account:
        type_order = {"assets": 0, "liabilities": 1, "equity": 2, "revenue": 3, "income": 3,
                       "costofgoodssold": 4, "costofgoods": 4, "cost": 4, "cogs": 4, "expenses": 5}
        type_default = 99
        results.sort(key=lambda r: (
            type_order.get(r["account"].split(":")[0].lower().replace(" ", "").replace("-", "").replace("_", ""), type_default),
            r["account"].lower()
        ))

    return jsonify({
        "account": account or "(all)",
        "results": results,
        "total": total_str,
        "debits": {k: fmt_amt(v, k) for k, v in sorted(debits.items())},
        "credits": {k: fmt_amt(v, k) for k, v in sorted(credits.items())},
    })


@app.route("/api/account-register")
def api_account_register():
    """Get register entries for a specific account (history-style)."""
    account = request.args.get("account", "")
    display_currency = request.args.get("display_currency", "")
    if not account:
        return jsonify({"error": "Missing account"}), 400
    content = get_journal_content()
    entries, total = parse_journal_entries(content=content, account=account)

    # Reformat amounts and compute totals
    totals_map = {}
    for e in entries:
        for p in e["postings"]:
            p["amount"] = convert_amount(p["amount"], display_currency) if display_currency else reformat_amount(p["amount"])
            amt = abs(parse_amount(p["amount"]))
            cur_match = re.search(r"[A-Z]{3}", p["amount"])
            cur = cur_match.group(0) if cur_match else ""
            if display_currency and display_currency != "mix":
                cur = display_currency
            totals_map[cur] = totals_map.get(cur, 0) + amt

    total_parts = []
    for cur, amt in sorted(totals_map.items()):
        if amt == 0:
            continue
        if not cur:
            total_parts.append(f"{amt:.2f}")
        elif cur == "JPY":
            total_parts.append(f"{int(amt)} {cur}")
        else:
            total_parts.append(f"{amt:.2f} {cur}")
    totals_str = ", ".join(total_parts) if total_parts else ""

    return jsonify({
        "account": account,
        "entries": entries,
        "total_entries": total,
        "totals": totals_str,
    })


def _total_for(tla, entries, single):
    """Sum amounts for accounts starting with a top-level prefix."""
    total = 0.0
    for e in entries:
        for p in e["postings"]:
            if p["account"].lower().startswith(tla.lower()):
                total += parse_amount(p["amount"])
    return total


def _top_level_accounts(entries):
    """Get unique top-level account prefixes from entries."""
    tlas = set()
    for e in entries:
        for p in e["postings"]:
            tla = p["account"].split(":")[0]
            tlas.add(tla)
    return sorted(tlas)


@app.route("/api/reports/balance")
def report_balance():
    balances = compute_balances()
    accounts = []
    amounts = []
    for acct, curs in sorted(balances.items()):
        if ":" not in acct:
            continue
        amt = sum(curs.values())
        if abs(amt) < 0.001:
            continue
        accounts.append(acct)
        amounts.append(amt)
    return jsonify({"accounts": accounts, "amounts": amounts})


@app.route("/api/reports/income-expenses")
def report_income_expenses():
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)
    cinfo = get_currency_info()
    single = cinfo["single"]

    tlas = _top_level_accounts(entries)
    lines = []
    for tla in tlas:
        tl = tla.lower()
        if tl in ("income", "revenue", "expenses", "costofgoodssold", "costofgoods", "cogs"):
            total = _total_for(tla, entries, single)
            if single:
                lines.append(f"  {tla:40s} {total:>10.2f}")
            else:
                lines.append(f"  {tla:40s} {total:>10.2f} USD")
    html = "\n".join(lines) if lines else "No income/expense data"
    return jsonify({"html": html})


@app.route("/api/reports/monthly")
def report_monthly():
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)

    monthly = {}
    for e in entries:
        month = e["date"][:7]
        # Transaction value = avg of absolute posting amounts (debit+credit cancels)
        abs_amts = [abs(parse_amount(p["amount"])) for p in e["postings"]]
        txn_val = sum(abs_amts) / len(abs_amts) if abs_amts else 0
        monthly[month] = monthly.get(month, 0) + txn_val

    months = sorted(monthly.keys())
    totals = [monthly[m] for m in months]
    return jsonify({"months": months, "totals": totals})


@app.route("/api/reports/register")
def report_register():
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)
    return jsonify({"csv": str(len(entries)) + " entries"})


@app.route("/api/reports/commodities")
def report_commodities():
    return jsonify({"commodities": get_commodities()})


@app.route("/api/reports/net-worth")
def report_net_worth():
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)
    cinfo = get_currency_info()
    single = cinfo["single"]

    assets = sum(parse_amount(p["amount"]) for e in entries for p in e["postings"]
                  if p["account"].lower().startswith("assets"))
    liabilities = sum(parse_amount(p["amount"]) for e in entries for p in e["postings"]
                       if p["account"].lower().startswith("liabilities"))
    equity = sum(parse_amount(p["amount"]) for e in entries for p in e["postings"]
                  if p["account"].lower().startswith("equity"))

    lines = [
        "Balance Sheet (approximate)",
        "-----------------------------",
        f"  Assets:              {assets:>10.2f}",
        f"  Liabilities:         {liabilities:>10.2f}",
        f"  Equity:              {equity:>10.2f}",
        "-----------------------------",
        f"  Net Worth:           {assets + liabilities + equity:>10.2f}",
    ]
    html = "\n".join(lines)
    return jsonify({"html": html})


@app.route("/api/reports/cashflow")
def report_cashflow():
    content = get_journal_content()
    entries, _ = parse_journal_entries(content=content)
    categories = []
    amounts = []

    # Compute net change per top-level account
    net = {}
    for e in entries:
        for p in e["postings"]:
            tla = p["account"].split(":")[0]
            net[tla] = net.get(tla, 0) + parse_amount(p["amount"])

    for tla in sorted(net.keys()):
        categories.append(tla)
        amounts.append(round(net[tla], 2))

    return jsonify({"categories": categories, "amounts": amounts})


@app.route("/api/setup/accounts")
def api_setup_accounts():
    sid = _get_sid()
    return jsonify({"accounts": _session_data[sid].get("accounts", {})})


@app.route("/api/setup/account", methods=["POST"])
def api_setup_save_account():
    """Save account metadata in-memory per session."""
    data = request.json
    name = data.get("name", "").strip()
    if not name:
        return jsonify({"error": "Account name required"}), 400

    related = data.get("related", [])
    all_accounts = get_accounts()
    for ra in related:
        if ra not in all_accounts:
            return jsonify({"error": f"Related Accounts must exist: '{ra}' not found in journal"}), 400

    sid = _get_sid()
    if "accounts" not in _session_data[sid]:
        _session_data[sid]["accounts"] = {}

    _session_data[sid]["accounts"][name] = {
        "description": data.get("description", "").strip(),
        "notes": data.get("notes", "").strip(),
        "related": related,
        "alias": data.get("alias", "").strip(),
        "payees": [p.strip() for p in data.get("payees", []) if p.strip()],
    }
    return jsonify({"status": "ok"})


@app.route("/api/setup/account/delete", methods=["POST"])
def api_setup_delete_account():
    """Delete account metadata from in-memory session store."""
    data = request.json
    name = data.get("name", "").strip()
    if not name:
        return jsonify({"error": "Account name required"}), 400
    sid = _get_sid()
    _session_data[sid].get("accounts", {}).pop(name, None)
    return jsonify({"status": "ok"})


@app.route("/api/settings")
def api_settings():
    """Get settings from in-memory session store."""
    sid = _get_sid()
    s = _session_data[sid].get("settings", {})
    return jsonify({
        "currencies": s.get("currencies", []),
        "rates": s.get("rates", {}),
        "default_rates": parse_journal_rates(),
        "journal_path": _session_data[sid]["path"],
    })


@app.route("/api/journal/sync-currencies", methods=["POST"])
def api_sync_currencies():
    """Insert commodity and P lines into in-memory journal content."""
    data = request.json
    currencies = data.get("currencies", {})
    if not currencies:
        return jsonify({"status": "ok"})

    content = get_journal_content()
    today = datetime.now().strftime("%Y-%m-%d")
    commodity_lines = []
    p_lines = []
    for cur, rate in currencies.items():
        cur = cur.strip().upper()
        if cur == "USD" or not cur or not rate:
            continue
        comm_line = f"commodity 1000.00 {cur}"
        if comm_line not in content:
            commodity_lines.append(comm_line)
        p_line = f"P {today} USD {rate} {cur}"
        p_lines.append(p_line)

    if not commodity_lines and not p_lines:
        return jsonify({"status": "ok"})

    lines = content.split("\n")
    insert_idx = 0
    for i, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("commodity ") or stripped.startswith("P "):
            insert_idx = i + 1
        elif stripped and not stripped.startswith(";") and not stripped.startswith("decimal"):
            break
    if insert_idx == 0:
        insert_idx = len(lines)
        for i, line in enumerate(lines):
            if line.strip() and not line.strip().startswith(";") and not line.strip().startswith("decimal") and not line.strip().startswith("commodity") and not line.strip().startswith("P"):
                insert_idx = i
                break

    for cl in commodity_lines:
        lines.insert(insert_idx, cl)
        insert_idx += 1
    for pl in p_lines:
        lines.insert(insert_idx, pl)
        insert_idx += 1

    set_journal_content("\n".join(lines) + "\n")
    return jsonify({"status": "ok"})


@app.route("/api/settings/save", methods=["POST"])
def api_settings_save():
    """Save settings to in-memory session store."""
    data = request.json
    sid = _get_sid()
    _session_data[sid]["settings"] = {
        "currencies": data.get("currencies", []),
        "rates": data.get("rates", {}),
    }
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    app.run(debug=False, port=5555)
