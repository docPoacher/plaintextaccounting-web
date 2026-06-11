/* hledger web interface frontend */

(function () {
    "use strict";

    let accounts = [];
    let commodities = [];
    let currentPage = "dashboard";
    let charts = {};
    let recentEntries = [];
    let historyEntries = [];
    let historyOffset = 0;
    let historyTimeframe = "month";
    let historyTotal = 0;
    let timeframeOffset = 0;
    const HISTORY_PAGE = 100;
    let sortState = { field: "date", dir: "desc" };
    let historySortState = { field: "date", dir: "desc" };
    let knownJournals = [];
    let dateState = { year: "", month: "", day: "", focused: "day" };
    let activeAccount = "";
    let accountDetailMode = "balance";
    let currencyDisplayModes = [];
    let currencyDisplayIdx = 0;

    let fuzzyState = {
        from: { active: false, items: [], selected: -1 },
        to: { active: false, items: [], selected: -1 },
    };

    /* DOM refs */
    const form = document.getElementById("transaction-form");
    const currencySelect = document.getElementById("currency");
    const amountInput = document.getElementById("amount");
    const toInput = document.getElementById("to-account");
    const fromInput = document.getElementById("from-account");
    const notesInput = document.getElementById("notes");
    const dateInput = document.getElementById("date");
    const idInput = document.getElementById("txn-id");
    const toDropdown = document.getElementById("to-dropdown");
    const fromDropdown = document.getElementById("from-dropdown");
    const statusMsg = document.getElementById("status-message");
    const reportTitle = document.getElementById("report-title");
    const reportText = document.getElementById("report-text");
    const journalSelect = document.getElementById("journal-select");
    const journalPath = document.getElementById("journal-path");
    const browseBtn = document.getElementById("browse-journal-btn");
    const dateSegs = document.querySelectorAll(".seg");

    const fileModal = document.getElementById("file-modal");
    const modalClose = document.getElementById("modal-close");
    const modalCancel = document.getElementById("modal-cancel");

    const viewDashboard = document.getElementById("view-dashboard");
    const viewHistory = document.getElementById("view-history");
    const viewAccounts = document.getElementById("view-accounts");
    const navLinks = document.querySelectorAll(".nav-link");
    const seeMoreBtn = document.getElementById("see-more-btn");

    const recentTbody = document.getElementById("recent-tbody");
    const historyTbody = document.getElementById("history-tbody");
    const historyPrev = document.getElementById("history-prev");
    const historyNext = document.getElementById("history-next");
    const historyPageInfo = document.getElementById("history-page-info");
    const historyWrapper = document.querySelector(".history-table");

    const tfBtns = document.querySelectorAll(".tf-btn");
    const customDateRange = document.getElementById("custom-date-range");
    const historyFrom = document.getElementById("history-from");
    const historyTo = document.getElementById("history-to");
    const customDateApply = document.getElementById("custom-date-apply");

    const accountsTree = document.getElementById("accounts-tree");
    const detailTitle = document.getElementById("account-detail-title");
    const detailTbody = document.getElementById("detail-tbody");
    const detailThead = document.getElementById("detail-thead");
    const modeBtns = document.querySelectorAll(".mode-btn");


    /* Init */
    async function init() {
        initCustomDate();
        setDateToToday();
        await loadNextId();
        await loadAccounts();
        await loadCommodities();
        await loadCurrencyInfo();
        await loadJournals();
        setupEventListeners();
        await loadRecent();
        loadReport("dashboard");
    }

    /* ===== Custom Date ===== */
    function initCustomDate() {
        updateDateDisplay();
        updateDateSegments();
    }

    function setDateToToday() {
        const now = new Date();
        dateState.year = String(now.getFullYear()).padStart(4, "0");
        dateState.month = String(now.getMonth() + 1).padStart(2, "0");
        dateState.day = String(now.getDate()).padStart(2, "0");
        dateState.focused = "day";
        updateDateDisplay();
        updateDateSegments();
    }

    function updateDateDisplay() {
        const v = `${dateState.year}-${dateState.month}-${dateState.day}`;
        if (dateInput.value !== v) dateInput.value = v;
        /* also update seg content */
        document.querySelector(".seg-year").textContent = dateState.year;
        document.querySelector(".seg-month").textContent = dateState.month;
        document.querySelector(".seg-day").textContent = dateState.day;
    }

    function updateDateSegments() {
        const isFocused = document.activeElement === dateInput;
        dateSegs.forEach((s) => {
            s.classList.toggle("active", isFocused && s.dataset.part === dateState.focused);
        });
    }

    function getDateValue() {
        return `${dateState.year}-${dateState.month}-${dateState.day}`;
    }

    function handleDateKeydown(e) {
        const parts = ["year", "month", "day"];
        const idx = parts.indexOf(dateState.focused);

        if (e.key === "ArrowLeft") {
            e.preventDefault();
            dateState.focused = parts[(idx - 1 + parts.length) % parts.length];
            updateDateDisplay();
            updateDateSegments();
        } else if (e.key === "ArrowRight") {
            e.preventDefault();
            dateState.focused = parts[(idx + 1) % parts.length];
            updateDateDisplay();
            updateDateSegments();
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            adjustDatePart(1);
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            adjustDatePart(-1);
        }
    }

    function adjustDatePart(delta) {
        const dim = daysInMonth();
        const min = { year: 1, month: 1, day: 1 };
        const max = { year: 9999, month: 12, day: dim };

        if (dateState.focused === "month") {
            let m = parseInt(dateState.month) + delta;
            if (m < 1) { m = 12; }
            if (m > 12) { m = 1; }
            dateState.month = String(m).padStart(2, "0");
            const d = parseInt(dateState.day);
            const newDim = daysInMonth();
            if (d > newDim) dateState.day = String(newDim).padStart(2, "0");
        } else if (dateState.focused === "day") {
            let d = parseInt(dateState.day) + delta;
            const dim = daysInMonth();
            if (d < 1) d = dim;
            if (d > dim) d = 1;
            dateState.day = String(d).padStart(2, "0");
        } else if (dateState.focused === "year") {
            let y = parseInt(dateState.year) + delta;
            dateState.year = clamp(y, 1, 9999).toString().padStart(4, "0");
        }
        updateDateDisplay();
        updateDateSegments();
    }

    function daysInMonth() {
        const y = parseInt(dateState.year) || 2026;
        const m = parseInt(dateState.month) || 1;
        return new Date(y, m, 0).getDate();
    }

    function clamp(val, minV, maxV) {
        return Math.max(minV, Math.min(maxV, val));
    }

    /* ===== Journal mgmt ===== */
    async function loadJournals() {
        const res = await fetch("/api/journals");
        const data = await res.json();
        knownJournals = data.journals;
        populateJournalDropdown(data.current);
    }

    function populateJournalDropdown(currentPath) {
        journalSelect.innerHTML = "";
        for (const j of knownJournals) {
            const opt = document.createElement("option");
            opt.value = j.path;
            opt.textContent = j.name;
            if (j.path === currentPath) opt.selected = true;
            journalSelect.appendChild(opt);
        }
        journalPath.textContent = currentPath;
    }

    async function switchJournal(path) {
        const res = await fetch("/api/journal", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path }),
        });
        const data = await res.json();
        if (data.status === "ok") {
            journalPath.textContent = path;
            await loadAccounts();
            await loadNextId();
            await loadRecent();
            refreshCharts();
            showStatus("Switched journal", "success");
        }
    }

    /* File upload — reads file in-browser, sends text content to server (no disk write) */
    function setupFileUpload() {
        const input = document.getElementById("file-upload-input");
        input.addEventListener("change", async () => {
            const file = input.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async (e) => {
                const content = e.target.result;
                try {
                    const res = await fetch("/api/journal/content", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ content }),
                    });
                    const data = await res.json();
                    if (data.status === "ok") {
                        closeFileBrowser();
                        await loadAccounts();
                        await loadNextId();
                        await loadRecent();
                        refreshCharts();
                        populateJournalDropdown("uploaded");
                        showStatus("Journal loaded in-memory", "success");
                    } else {
                        showStatus(data.error || "Upload failed", "error");
                    }
                } catch (err) {
                    showStatus("Upload error", "error");
                }
            };
            reader.readAsText(file);
            input.value = "";
        });
    }

    function openFileBrowser() { fileModal.classList.remove("hidden"); }
    function closeFileBrowser() { fileModal.classList.add("hidden"); }

    /* ID */
    async function loadNextId() {
        const res = await fetch("/api/next-id");
        const data = await res.json();
        if (!idInput.dataset.userEdited) idInput.value = data.id;
    }

    /* Accounts */
    async function loadAccounts() {
        const res = await fetch("/api/accounts");
        const data = await res.json();
        accounts = data.accounts.sort();
    }

    /* Commodities */
    async function loadCommodities() {
        const res = await fetch("/api/commodities");
        const data = await res.json();
        if (data.commodities.length > 0) {
            commodities = [...new Set(["USD", ...data.commodities])];
        } else {
            commodities = ["USD"];
        }
        populateCurrencyDropdown();
    }

    function populateCurrencyDropdown() {
        currencySelect.innerHTML = "";
        const list = commodities.length > 0 ? commodities : ["USD"];
        for (const c of list.slice(0, 10)) {
            const opt = document.createElement("option");
            opt.value = c;
            opt.textContent = c;
            if (c === "USD") opt.selected = true;
            currencySelect.appendChild(opt);
        }
    }

    async function loadCurrencyInfo() {
        const res = await fetch("/api/currency-info");
        const data = await res.json();
        if (data.commodities.length > 1) {
            currencyDisplayModes = ["mix", ...data.commodities];
        } else {
            currencyDisplayModes = ["mix"];
        }
    }

    /* ===== Fuzzy ===== */
    function fuzzyMatch(query, target) {
        const lcQuery = query.toLowerCase();
        const lcTarget = target.toLowerCase();
        let qi = 0, score = 0, matches = [];
        for (let ti = 0; ti < lcTarget.length && qi < lcQuery.length; ti++) {
            if (lcTarget[ti] === lcQuery[qi]) {
                matches.push(ti);
                if (ti > 0 && lcTarget[ti - 1] === ":") score += 10;
                else if (ti === 0) score += 5;
                qi++;
            }
        }
        if (qi < lcQuery.length) return null;
        score += matches.length;
        return { score, target, matches };
    }

    function renderFuzzyDropdown(inputEl, dropdownEl, stateKey, query) {
        const state = fuzzyState[stateKey];
        if (!query || !query.length) {
            state.active = false; state.items = []; state.selected = -1;
            dropdownEl.classList.remove("visible"); return;
        }
        const results = [];
        for (const acc of accounts) { const m = fuzzyMatch(query, acc); if (m) results.push(m); }
        results.sort((a, b) => b.score - a.score);
        state.items = results.slice(0, 15);
        state.selected = -1;
        state.active = true;
        if (!state.items.length) { dropdownEl.classList.remove("visible"); return; }
        dropdownEl.innerHTML = state.items.map((item, i) => {
            let h = "", li = 0;
            for (const mi of item.matches) {
                h += escapeHtml(item.target.slice(li, mi));
                h += `<span class="match">${escapeHtml(item.target[mi])}</span>`;
                li = mi + 1;
            }
            h += escapeHtml(item.target.slice(li));
            return `<div class="fuzzy-item" data-index="${i}" title="${escapeHtml(item.target)}">${h}</div>`;
        }).join("");
        dropdownEl.querySelectorAll(".fuzzy-item").forEach((el, i) => {
            el.addEventListener("mouseenter", () => { state.selected = i; updateDropdownSelection(dropdownEl, stateKey); });
            el.addEventListener("click", () => { selectFuzzyItem(inputEl, dropdownEl, stateKey, i); });
        });
        dropdownEl.classList.add("visible");
    }

    function updateDropdownSelection(dropdownEl, stateKey) {
        const state = fuzzyState[stateKey];
        dropdownEl.querySelectorAll(".fuzzy-item").forEach((el, i) => el.classList.toggle("selected", i === state.selected));
        const sel = dropdownEl.querySelector(".fuzzy-item.selected");
        if (sel) sel.scrollIntoView({ block: "nearest" });
    }

    function selectFuzzyItem(inputEl, dropdownEl, stateKey, index) {
        const state = fuzzyState[stateKey];
        if (index >= 0 && index < state.items.length) {
            inputEl.value = state.items[index].target;
            state.active = false; state.items = []; state.selected = -1;
            dropdownEl.classList.remove("visible");
            inputEl.focus();
        }
    }

    function handleFuzzyKeydown(e, inputEl, dropdownEl, stateKey) {
        const state = fuzzyState[stateKey];
        if (!state.active) return false;
        if (e.key === "Tab" || e.key === "ArrowDown") {
            e.preventDefault();
            state.selected = (state.selected + 1) % state.items.length;
            updateDropdownSelection(dropdownEl, stateKey); return true;
        }
        if (e.key === "ArrowUp") {
            e.preventDefault();
            state.selected = (state.selected - 1 + state.items.length) % state.items.length;
            updateDropdownSelection(dropdownEl, stateKey); return true;
        }
        if (e.key === "Enter" && state.selected >= 0) {
            e.preventDefault(); selectFuzzyItem(inputEl, dropdownEl, stateKey, state.selected); return true;
        }
        if (e.key === "Escape") { state.active = false; dropdownEl.classList.remove("visible"); return true; }
        return false;
    }

    function escapeHtml(str) {
        const d = document.createElement("div");
        d.textContent = str;
        return d.innerHTML;
    }

    /* ===== Event Listeners ===== */
    function setupEventListeners() {
        dateInput.addEventListener("keydown", handleDateKeydown);
        dateInput.addEventListener("focus", () => {
            dateInput.classList.add("focused");
            updateDateSegments();
        });
        dateInput.addEventListener("blur", () => {
            dateInput.classList.remove("focused");
            updateDateSegments();
        });

        journalSelect.addEventListener("change", () => switchJournal(journalSelect.value));

        browseBtn.addEventListener("click", openFileBrowser);
        modalClose.addEventListener("click", closeFileBrowser);
        modalCancel.addEventListener("click", closeFileBrowser);
        fileModal.addEventListener("click", (e) => { if (e.target === fileModal) closeFileBrowser(); });

        idInput.addEventListener("input", () => { idInput.dataset.userEdited = "true"; });

        toInput.addEventListener("input", () => renderFuzzyDropdown(toInput, toDropdown, "to", toInput.value.trim()));
        toInput.addEventListener("keydown", (e) => handleFuzzyKeydown(e, toInput, toDropdown, "to"));
        fromInput.addEventListener("input", () => renderFuzzyDropdown(fromInput, fromDropdown, "from", fromInput.value.trim()));
        fromInput.addEventListener("keydown", (e) => handleFuzzyKeydown(e, fromInput, fromDropdown, "from"));

        document.addEventListener("click", (e) => {
            if (!e.target.closest(".fuzzy-group")) {
                for (const k of ["from", "to"]) { fuzzyState[k].active = false; fuzzyState[k].items = []; fuzzyState[k].selected = -1; }
                fromDropdown.classList.remove("visible");
                toDropdown.classList.remove("visible");
            }
        });

        form.addEventListener("submit", async (e) => { e.preventDefault(); await submitEntry(); });

        navLinks.forEach((link) => {
            link.addEventListener("click", async (e) => {
                e.preventDefault();
                if (link.dataset.page) await switchPage(link.dataset.page);
                else if (link.dataset.report) { switchPage("dashboard"); loadReport(link.dataset.report); highlightNav(link); }
            });
        });

        seeMoreBtn.addEventListener("click", () => { switchPage("history"); });

        document.querySelectorAll("#recent-table th[data-sort]").forEach((th) => {
            th.addEventListener("click", () => {
                const f = th.dataset.sort;
                if (sortState.field === f) sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
                else { sortState.field = f; sortState.dir = f === "date" || f === "id" ? "desc" : "asc"; }
                renderRecentTable();
                updateSortHeaders("recent-table", sortState);
            });
        });

        document.querySelectorAll("#history-table th[data-sort]").forEach((th) => {
            th.addEventListener("click", () => {
                const f = th.dataset.sort;
                if (historySortState.field === f) historySortState.dir = historySortState.dir === "asc" ? "desc" : "asc";
                else { historySortState.field = f; historySortState.dir = f === "date" || f === "id" ? "desc" : "asc"; }
                historyOffset = 0;
                loadHistory();
                updateSortHeaders("history-table", historySortState);
                scrollToTop(historyWrapper);
            });
        });

        historyPrev.addEventListener("click", () => {
            historyOffset = Math.max(0, historyOffset - HISTORY_PAGE);
            loadHistory();
            scrollToTop(historyWrapper);
        });

        historyNext.addEventListener("click", () => {
            historyOffset += HISTORY_PAGE;
            loadHistory();
            scrollToTop(historyWrapper);
        });

        tfBtns.forEach((btn) => {
            btn.addEventListener("click", () => {
                tfBtns.forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                historyTimeframe = btn.dataset.timeframe;
                timeframeOffset = 0;
                if (historyTimeframe === "custom") customDateRange.classList.remove("hidden");
                else { customDateRange.classList.add("hidden"); historyOffset = 0; loadHistory(); }
            });
        });

        customDateApply.addEventListener("click", () => { historyOffset = 0; loadHistory(); });

        modeBtns.forEach((btn) => {
            btn.addEventListener("click", () => {
                modeBtns.forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                accountDetailMode = btn.dataset.mode;
                if (activeAccount !== undefined && activeAccount !== null) loadAccountDetail(activeAccount);
            });
        });

        document.getElementById("tf-prev").addEventListener("click", () => {
            if (historyTimeframe === "lifetime" || historyTimeframe === "custom") return;
            timeframeOffset++;
            loadHistory();
        });
        document.getElementById("tf-next").addEventListener("click", () => {
            if (historyTimeframe === "lifetime" || historyTimeframe === "custom") return;
            timeframeOffset--;
            loadHistory();
        });

        const accHeading = document.getElementById("accounts-heading");
        if (accHeading) {
            accHeading.addEventListener("click", () => {
                activeAccount = "";
                detailTitle.textContent = "All Accounts";
                accountDetailMode = "balance";
                document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
                const balBtn = document.querySelector('.mode-btn[data-mode="balance"]');
                if (balBtn) balBtn.classList.add("active");
                loadAccountDetail("");
                accountsTree.querySelectorAll(".acc-tree-node").forEach((el) => el.classList.remove("selected"));
            });
        }

        setupFileUpload();
    }

    function highlightNav(el) {
        navLinks.forEach((l) => l.classList.remove("active"));
        el.classList.add("active");
    }

    async function switchPage(page) {
        currentPage = page;
        viewDashboard.classList.add("hidden");
        viewHistory.classList.add("hidden");
        viewAccounts.classList.add("hidden");
        navLinks.forEach((l) => l.classList.remove("active"));

        if (page === "dashboard") {
            viewDashboard.classList.remove("hidden");
            document.getElementById("nav-dashboard").classList.add("active");
            await loadRecent();
            loadReport("dashboard");
        } else if (page === "history") {
            historyTimeframe = "month";
            historyOffset = 0;
            timeframeOffset = 0;
            tfBtns.forEach((b) => b.classList.remove("active"));
            const monthBtn = document.querySelector('.tf-btn[data-timeframe="month"]');
            if (monthBtn) monthBtn.classList.add("active");
            customDateRange.classList.add("hidden");
            await loadHistory();
            viewHistory.classList.remove("hidden");
            document.getElementById("nav-history").classList.add("active");
        } else if (page === "accounts") {
            viewAccounts.classList.remove("hidden");
            document.getElementById("nav-accounts").classList.add("active");
            loadAccountsTree();
            activeAccount = "";
            detailTitle.textContent = "All Accounts";
            accountDetailMode = "balance";
            const modeDefault = document.querySelector('.mode-btn[data-mode="balance"]');
            if (modeDefault) {
                document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
                modeDefault.classList.add("active");
            }
            loadAccountDetail("");
        }
    }

    function scrollToTop(el) {
        if (el) el.scrollTop = 0;
    }

    function updateSortHeaders(tableId, state) {
        document.querySelectorAll(`#${tableId} th`).forEach((th) => {
            th.classList.remove("sorted-asc", "sorted-desc");
            if (th.dataset.sort === state.field) th.classList.add(state.dir === "asc" ? "sorted-asc" : "sorted-desc");
        });
    }

    /* ===== Submit ===== */
    async function submitEntry() {
        const data = {
            amount: amountInput.value, currency: currencySelect.value,
            from: fromInput.value, to: toInput.value,
            notes: notesInput.value, date: getDateValue(), id: idInput.value,
        };
        try {
            const res = await fetch("/api/entry", { method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data),
            });
            const result = await res.json();
            if (result.status === "ok") {
                showStatus("Entry added", "success");
                clearForm();
                idInput.dataset.userEdited = "";
                await loadNextId();
                await loadRecent();
                refreshCharts();
            } else showStatus(result.error || "Error", "error");
        } catch (err) { showStatus("Network error: " + err.message, "error"); }
    }

    function clearForm() {
        amountInput.value = ""; toInput.value = ""; fromInput.value = "";
        notesInput.value = ""; setDateToToday(); amountInput.focus();
    }

    function showStatus(msg, type) {
        statusMsg.textContent = msg;
        statusMsg.className = type;
        setTimeout(() => { statusMsg.textContent = ""; statusMsg.className = ""; }, 3000);
    }

    /* ===== Recent ===== */
    async function loadRecent() {
        const res = await fetch("/api/recent?limit=15");
        const data = await res.json();
        recentEntries = data.entries;
        renderRecentTable();
    }

    function fromToBySign(postings) {
        const p0 = postings[0], p1 = postings[1];
        if (!p0 || !p1) return { toAcc: p0?.account||"", fromAcc: p1?.account||"", amt: p0?.amount||"" };
        const n0 = /-\d/.test(p0.amount), n1 = /-\d/.test(p1.amount);
        if (n0 && !n1) return { fromAcc: p0.account, toAcc: p1.account, amt: p1.amount };
        if (n1 && !n0) return { fromAcc: p1.account, toAcc: p0.account, amt: p0.amount };
        return { toAcc: p0.account, fromAcc: p1.account, amt: p0.amount };
    }

    function renderRecentTable() {
        const sorted = [...recentEntries].sort((a, b) => sortEntries(a, b, sortState));
        recentTbody.innerHTML = "";
        for (const e of sorted) {
            const tr = document.createElement("tr");
            const { toAcc, fromAcc, amt } = fromToBySign(e.postings);
            const neg = /-\d/.test(amt);
            tr.innerHTML = `<td class="col-date">${e.date}</td><td class="col-id">${e.id || "-"}</td>
                <td class="col-desc">${escapeHtml(e.description)}</td>
                <td class="col-account" title="${escapeHtml(toAcc)}">${escapeHtml(toAcc)}</td>
                <td class="col-account" title="${escapeHtml(fromAcc)}">${escapeHtml(fromAcc)}</td>
                <td class="col-amount ${neg ? "amount-neg" : "amount-pos"}">${amt}</td>`;
            recentTbody.appendChild(tr);
        }
    }

    /* ===== History ===== */
    function computeDateRange(timeframe, offset) {
        const now = new Date();
        let y, m;
        switch (timeframe) {
            case "month":
                y = now.getFullYear();
                m = now.getMonth() + offset;
                y += Math.floor(m / 12);
                m = ((m % 12) + 12) % 12;
                return {
                    from: `${y}-${String(m + 1).padStart(2, "0")}-01`,
                    to: `${y}-${String(m + 1).padStart(2, "0")}-${String(new Date(y, m + 1, 0).getDate()).padStart(2, "0")}`,
                };
            case "year":
                y = now.getFullYear() + offset;
                return { from: `${y}-01-01`, to: `${y}-12-31` };
            case "5year":
                return {
                    from: `${now.getFullYear() - 5 + offset}-01-01`,
                    to: `${now.getFullYear() + offset}-12-31`,
                };
            default:
                return { from: "", to: "" };
        }
    }

    async function loadHistory() {
        const params = new URLSearchParams({ limit: HISTORY_PAGE, offset: historyOffset });
        if (historyTimeframe === "custom") {
            if (historyFrom.value) params.set("date_from", historyFrom.value);
            if (historyTo.value) params.set("date_to", historyTo.value);
        } else if (historyTimeframe !== "lifetime") {
            if (timeframeOffset === 0) {
                params.set("timeframe", historyTimeframe);
            } else {
                const range = computeDateRange(historyTimeframe, timeframeOffset);
                params.set("date_from", range.from);
                params.set("date_to", range.to);
            }
        }
        // All sorting is done client-side; server returns date-desc
        const res = await fetch(`/api/transactions?${params}`);
        const data = await res.json();
        historyEntries = data.entries;
        historyTotal = data.total;
        renderHistoryTable();
        updateHistoryPagination();
        updateArrowState();
    }

    function renderHistoryTable() {
        const sorted = [...historyEntries].sort((a, b) => sortEntries(a, b, historySortState));
        historyTbody.innerHTML = "";
        for (const e of sorted) {
            const tr = document.createElement("tr");
            const { toAcc, fromAcc, amt } = fromToBySign(e.postings);
            const neg = /-\d/.test(amt);
            tr.innerHTML = `<td class="col-date">${e.date}</td><td class="col-id">${e.id || "-"}</td>
                <td class="col-desc">${escapeHtml(e.description)}</td>
                <td class="col-account" title="${escapeHtml(toAcc)}">${escapeHtml(toAcc)}</td>
                <td class="col-account" title="${escapeHtml(fromAcc)}">${escapeHtml(fromAcc)}</td>
                <td class="col-amount ${neg ? "amount-neg" : "amount-pos"}">${amt}</td>`;
            historyTbody.appendChild(tr);
        }
        updateSortHeaders("history-table", historySortState);
    }

    function updateHistoryPagination() {
        const page = Math.floor(historyOffset / HISTORY_PAGE) + 1;
        const totalPages = Math.ceil(historyTotal / HISTORY_PAGE) || 1;
        historyPageInfo.textContent = `Page ${page} of ${totalPages} (${historyTotal} entries)`;
        historyPrev.disabled = historyOffset === 0;
        historyNext.disabled = historyOffset + HISTORY_PAGE >= historyTotal;
    }

    function updateArrowState() {
        const prev = document.getElementById("tf-prev");
        const next = document.getElementById("tf-next");
        const label = document.getElementById("tf-center-label");
        if (!prev || !next || !label) return;
        if (historyTimeframe === "lifetime" || historyTimeframe === "custom") {
            prev.disabled = true;
            next.disabled = true;
            label.style.display = "none";
            return;
        }
        label.style.display = "inline";
        prev.disabled = timeframeOffset >= 0;
        if (historyTimeframe === "month") next.disabled = timeframeOffset <= -120;
        else if (historyTimeframe === "year") next.disabled = timeframeOffset <= -50;
        else if (historyTimeframe === "5year") next.disabled = timeframeOffset <= -20;
        else next.disabled = false;

        const now = new Date();
        if (historyTimeframe === "month") {
            const d = new Date(now.getFullYear(), now.getMonth() + timeframeOffset, 1);
            const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
            if (d.getFullYear() === now.getFullYear()) {
                label.textContent = months[d.getMonth()];
            } else {
                label.textContent = `${months[d.getMonth()]} ${d.getFullYear()}`;
            }
        } else if (historyTimeframe === "year") {
            label.textContent = `${now.getFullYear() + timeframeOffset}`;
        } else if (historyTimeframe === "5year") {
            const start = now.getFullYear() - 5 + timeframeOffset;
            const end = now.getFullYear() + timeframeOffset;
            label.textContent = `${start} - ${end}`;
        }
    }

    function sortEntries(a, b, state) {
        let va, vb;
        const aFT = fromToBySign(a.postings), bFT = fromToBySign(b.postings);
        switch (state.field) {
            case "date": va = a.date; vb = b.date; break;
            case "id": va = parseInt(a.id) || 0; vb = parseInt(b.id) || 0; break;
            case "description": va = a.description.toLowerCase(); vb = b.description.toLowerCase(); break;
            case "to": va = aFT.toAcc.toLowerCase(); vb = bFT.toAcc.toLowerCase(); break;
            case "from": va = aFT.fromAcc.toLowerCase(); vb = bFT.fromAcc.toLowerCase(); break;
            case "amount": va = parseFloat(aFT.amt?.replace(/[^0-9.-]/g, "")) || 0; vb = parseFloat(bFT.amt?.replace(/[^0-9.-]/g, "")) || 0; break;
            default: return 0;
        }
        if (typeof va === "string") return state.dir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
        return state.dir === "asc" ? va - vb : vb - va;
    }

    /* ===== Accounts ===== */
    async function loadAccountsTree() {
        const res = await fetch("/api/accounts-tree");
        const data = await res.json();
        accountsTree.innerHTML = "";

        const grid = document.createElement("div");
        grid.className = "acc-tree-grid";

        const leftCol = document.createElement("div");
        leftCol.className = "acc-tree-col";
        const rightCol = document.createElement("div");
        rightCol.className = "acc-tree-col";

        const leftParents = ["Expenses"];
        const rightParents = ["Liabilities", "Equity"];
        const otherParents = ["Assets", "Revenue", "Income"];

        for (const parent of leftParents) {
            if (data.tree[parent]) addTreeToColumn(leftCol, parent, data.tree[parent]);
        }
        for (const parent of rightParents) {
            if (data.tree[parent]) addTreeToColumn(rightCol, parent, data.tree[parent]);
        }

        grid.appendChild(leftCol);
        grid.appendChild(rightCol);
        accountsTree.appendChild(grid);

        const otherSection = document.createElement("div");
        otherSection.className = "acc-tree-other";
        for (const parent of otherParents) {
            if (data.tree[parent]) addTreeToColumn(otherSection, parent, data.tree[parent]);
        }
        if (otherSection.children.length) accountsTree.appendChild(otherSection);

        if (activeAccount) selectAccount(activeAccount);
    }

    function addTreeToColumn(container, parentName, nodeData) {
        const div = document.createElement("div");
        div.className = `acc-tree-parent ${parentName}`;
        const label = document.createElement("div");
        label.className = "acc-tree-parent-label";
        label.textContent = parentName;
        label.addEventListener("click", (e) => {
            e.stopPropagation();
            selectAccount(nodeData.full_name);
        });
        div.appendChild(label);
        const treeDiv = document.createElement("div");
        treeDiv.className = "acc-tree-children";
        renderTreeNode(treeDiv, nodeData.children);
        div.appendChild(treeDiv);
        container.appendChild(div);
    }

    function renderTreeNode(container, nodeData) {
        const keys = Object.keys(nodeData).sort();
        for (const name of keys) {
            const data = nodeData[name];
            const nodeDiv = document.createElement("div");
            nodeDiv.className = "acc-tree-node";
            nodeDiv.title = data.full_name;

            const inner = document.createElement("div");
            inner.className = "acc-tree-node-inner";

            const nameSpan = document.createElement("span");
            nameSpan.className = "acc-tree-node-name";
            nameSpan.textContent = name;

            inner.appendChild(nameSpan);

            if (data.balance) {
                const balSpan = document.createElement("span");
                balSpan.className = "acc-tree-node-bal";
                balSpan.textContent = data.balance;
                inner.appendChild(balSpan);
            }

            nodeDiv.appendChild(inner);
            nodeDiv.addEventListener("click", (e) => {
                e.stopPropagation();
                selectAccount(data.full_name);
            });

            container.appendChild(nodeDiv);

            const childKeys = Object.keys(data.children);
            if (childKeys.length > 0) {
                const childContainer = document.createElement("div");
                childContainer.className = "acc-tree-children";
                renderTreeNode(childContainer, data.children);
                nodeDiv.appendChild(childContainer);
            }
        }
    }

    function selectAccount(acc) {
        activeAccount = acc;
        accountsTree.querySelectorAll(".acc-tree-node").forEach((el) => {
            el.classList.toggle("selected", el.title === acc);
        });
        detailTitle.textContent = acc;
        loadAccountDetail(acc);
    }

    function cycleCurrency() {
        if (currencyDisplayModes.length < 2) return;
        currencyDisplayIdx = (currencyDisplayIdx + 1) % currencyDisplayModes.length;
        loadAccountDetail(activeAccount);
    }

    async function loadAccountDetail(acc) {
        const curMode = currencyDisplayModes.length > 0 ? currencyDisplayModes[currencyDisplayIdx] : "";
        const curParam = curMode && curMode !== "mix" ? `&display_currency=${curMode}` : "";
        const curLabel = curMode ? `[${curMode}]` : "";
        if (accountDetailMode === "register" && !acc) {
            accountDetailMode = "balance";
            document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
            const balBtn = document.querySelector('.mode-btn[data-mode="balance"]');
            if (balBtn) balBtn.classList.add("active");
        }
        if (accountDetailMode === "balance") {
            const res = await fetch(`/api/account-balance?account=${encodeURIComponent(acc)}${curParam}`);
            const data = await res.json();
            const balClickable = currencyDisplayModes.length > 1 ? 'cursor:pointer;' : '';
            detailThead.innerHTML = `<tr><th class="col-acc-w">Account</th><th class="col-bal-w" id="detail-amount-header" style="${balClickable}">Balance ${curLabel}</th></tr>`;
            const balHdr = document.getElementById("detail-amount-header");
            if (balHdr && currencyDisplayModes.length > 1) balHdr.addEventListener("click", cycleCurrency);
            detailTbody.innerHTML = "";
            let lastType = "";
            for (const r of data.results) {
                const top = r.account.split(":")[0];
                const humanType = top.charAt(0).toUpperCase() + top.slice(1).replace(/([A-Z])/g, " $1").trim();
                if (!acc && top.toLowerCase() !== lastType) {
                    lastType = top.toLowerCase();
                    const sep = document.createElement("tr");
                    sep.className = "acc-type-sep";
                    sep.innerHTML = `<td colspan="2">${humanType}</td>`;
                    detailTbody.appendChild(sep);
                }
                const tr = document.createElement("tr");
                tr.innerHTML = `<td>${escapeHtml(r.account)}</td><td class="col-amount">${r.balance}</td>`;
                detailTbody.appendChild(tr);
            }
            if (data.total) {
                const tr = document.createElement("tr");
                tr.style.borderTop = "2px solid var(--accent)";
                tr.style.fontWeight = "600";
                tr.innerHTML = `<td>Total</td><td class="col-amount">${escapeHtml(data.total)}</td>`;
                detailTbody.appendChild(tr);
            }
            const hasDebits = Object.keys(data.debits).length > 0;
            const hasCredits = Object.keys(data.credits).length > 0;
            if (hasDebits || hasCredits) {
                const tr = document.createElement("tr");
                const parts = [];
                if (hasDebits) parts.push("Debits: " + Object.values(data.debits).join(", "));
                if (hasCredits) parts.push("Credits: " + Object.values(data.credits).join(", "));
                tr.innerHTML = `<td colspan="2" style="text-align:right;padding:0.4rem 0.6rem;">${parts.join(" | ")}</td>`;
                detailTbody.appendChild(tr);
            }
        } else {
            const res = await fetch(`/api/account-register?account=${encodeURIComponent(acc)}${curParam}`);
            const data = await res.json();
            const amtClickable = currencyDisplayModes.length > 1 ? 'cursor:pointer;' : '';
            detailThead.innerHTML = `<tr><th class="col-date-w">Date</th><th class="col-id-w">ID</th><th class="col-desc-w">Description</th><th class="col-to-w">To</th><th class="col-from-w">From</th><th class="col-amt-w" id="detail-amount-header" style="${amtClickable}">Amount ${curLabel}</th></tr>`;
            const amtHdr = document.getElementById("detail-amount-header");
            if (amtHdr && currencyDisplayModes.length > 1) amtHdr.addEventListener("click", cycleCurrency);
            detailTbody.innerHTML = "";
            for (const e of data.entries) {
                const tr = document.createElement("tr");
                const { toAcc, fromAcc, amt } = fromToBySign(e.postings);
                const neg = /-\d/.test(amt);
                tr.innerHTML = `<td class="col-date">${e.date}</td>
                    <td class="col-id">${e.id || "-"}</td>
                    <td class="col-desc">${escapeHtml(e.description)}</td>
                    <td class="col-account" title="${escapeHtml(toAcc)}">${escapeHtml(toAcc)}</td>
                    <td class="col-account" title="${escapeHtml(fromAcc)}">${escapeHtml(fromAcc)}</td>
                    <td class="col-amount ${neg ? "amount-neg" : "amount-pos"}">${amt}</td>`;
                detailTbody.appendChild(tr);
            }
            if (data.totals) {
                const tr = document.createElement("tr");
                tr.style.borderTop = "2px solid var(--accent)";
                tr.style.fontWeight = "600";
                tr.innerHTML = `<td colspan="2" style="text-align:left;padding:0.4rem 0.6rem;font-size:0.65rem;">Total</td><td colspan="4" class="col-amount" style="text-align:right;white-space:normal;word-break:break-all;">${escapeHtml(data.totals)}</td>`;
                detailTbody.appendChild(tr);
            }
        }
    }

    /* ===== Reports ===== */
    async function loadReport(report) {
        reportText.classList.remove("visible");
        reportTitle.textContent = report === "dashboard" ? "Dashboard" :
            report.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

        if (report === "dashboard") {
            document.querySelector(".charts-grid").style.display = "grid";
            await loadDashboard();
        } else {
            document.querySelector(".charts-grid").style.display =
                report === "income-expenses" || report === "net-worth" ? "none" : "grid";
            await loadSpecificReport(report);
        }
    }

    async function loadDashboard() {
        await Promise.all([loadBalanceChart(), loadMonthlyChart(), loadCashflowChart()]);
    }

    async function loadSpecificReport(report) {
        const ep = { balance: "/api/reports/balance", "income-expenses": "/api/reports/income-expenses",
            monthly: "/api/reports/monthly", "net-worth": "/api/reports/net-worth", cashflow: "/api/reports/cashflow" };
        const res = await fetch(ep[report]);
        const data = await res.json();
        if (data.html) { reportText.textContent = data.html; reportText.classList.add("visible"); }
        else await loadDashboard();
    }

    async function refreshCharts() { await loadDashboard(); }

    /* ===== Charts ===== */
    async function loadBalanceChart() {
        const res = await fetch("/api/reports/balance");
        const data = await res.json();
        if (charts.balance) charts.balance.destroy();
        charts.balance = new Chart(document.getElementById("balance-chart"), {
            type: "bar",
            data: {
                labels: data.accounts.map((a) => a.split(":").pop()),
                datasets: [{
                    label: "Balance", data: data.amounts,
                    backgroundColor: data.amounts.map((v) => v >= 0 ? "rgba(0,212,170,0.6)" : "rgba(233,69,96,0.6)"),
                    borderColor: data.amounts.map((v) => v >= 0 ? "#00d4aa" : "#e94560"),
                    borderWidth: 1,
                }],
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { display: false }, title: { display: true, text: "Account Balances", color: "#e4e4e4" } },
                scales: { x: { ticks: { color: "#a0a0a0", maxRotation: 45 }, grid: { color: "#2a2a4a" } }, y: { ticks: { color: "#a0a0a0" }, grid: { color: "#2a2a4a" } } },
            },
        });
    }

    async function loadMonthlyChart() {
        const res = await fetch("/api/reports/monthly");
        const data = await res.json();
        if (charts.monthly) charts.monthly.destroy();
        charts.monthly = new Chart(document.getElementById("monthly-chart"), {
            type: "line", data: { labels: data.months, datasets: [{ label: "Monthly Net", data: data.totals, borderColor: "#00d4aa", backgroundColor: "rgba(0,212,170,0.1)", fill: true, tension: 0.3 }] },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, title: { display: true, text: "Monthly Cashflow", color: "#e4e4e4" } }, scales: { x: { ticks: { color: "#a0a0a0" }, grid: { color: "#2a2a4a" } }, y: { ticks: { color: "#a0a0a0" }, grid: { color: "#2a2a4a" } } } },
        });
    }

    async function loadCashflowChart() {
        const res = await fetch("/api/reports/cashflow");
        const data = await res.json();
        if (charts.cashflow) charts.cashflow.destroy();
        charts.cashflow = new Chart(document.getElementById("cashflow-chart"), {
            type: "doughnut", data: { labels: data.categories, datasets: [{ data: data.amounts.map(Math.abs), backgroundColor: ["#00d4aa","#e94560","#0f3460","#533483","#16213e","#1a1a2e","#ff6b6b","#4ecdc4","#45b7d1","#96ceb4","#ffeaa7","#dfe6e9"], borderWidth: 0 }] },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "right", labels: { color: "#a0a0a0", font: { size: 10 } } }, title: { display: true, text: "Spending by Category", color: "#e4e4e4" } } },
        });
    }

    /* ===== Setup ===== */
    let setupSelectedAccount = "";
    let setupAccountsMeta = {};
    let setupRelatedTags = [];
    let setupCreateNewMode = false;
    let setupRelatedSelectedIdx = -1;

    function renderSetupTree() {
        const list = document.getElementById("setup-tree-list");
        const createNewEl = list.querySelector(".create-new");
        list.innerHTML = "";
        list.appendChild(createNewEl);

        // Build tree from accounts list
        const tree = {};
        for (const acc of accounts) {
            const parts = acc.split(":");
            let cur = tree;
            for (let i = 0; i < parts.length; i++) {
                const full = parts.slice(0, i + 1).join(":");
                if (!cur[parts[i]]) cur[parts[i]] = { full_name: full, children: {} };
                cur = cur[parts[i]].children;
            }
        }

        function renderNodes(container, nodes, depth) {
            const keys = Object.keys(nodes).sort();
            for (const name of keys) {
                const data = nodes[name];
                const div = document.createElement("div");
                div.className = "setup-tree-item";
                div.textContent = name;
                div.title = data.full_name;
                div.dataset.account = data.full_name;
                div.addEventListener("click", (e) => {
                    e.stopPropagation();
                    selectSetupAccount(data.full_name);
                });
                container.appendChild(div);
                const ck = Object.keys(data.children);
                if (ck.length > 0) {
                    const childC = document.createElement("div");
                    childC.className = "setup-tree-children";
                    renderNodes(childC, data.children, depth + 1);
                    div.appendChild(childC);
                }
            }
        }

        renderNodes(list, tree, 0);
    }

    async function loadSetupAccounts() {
        const res = await fetch("/api/setup/accounts");
        const data = await res.json();
        setupAccountsMeta = data.accounts || {};
        renderSetupTree();
        if (setupSelectedAccount) {
            // Re-select and reload form
            selectSetupAccount(setupSelectedAccount);
        }
    }

    function selectSetupAccount(name) {
        setupSelectedAccount = name;
        setupCreateNewMode = false;
        document.querySelectorAll("#setup-tree-list .setup-tree-item").forEach((el) => {
            el.classList.toggle("selected", el.dataset.account === name);
        });
        const display = document.getElementById("setup-account-name-display");
        display.textContent = name;
        const meta = setupAccountsMeta[name] || {};
        document.getElementById("setup-description").value = meta.description || "";
        document.getElementById("setup-payees").value = (meta.payees || []).join(", ");
        document.getElementById("setup-alias").value = meta.alias || "";
        document.getElementById("setup-notes").value = meta.notes || "";
        setupRelatedTags = (meta.related || []).slice();
        renderSetupRelatedTags();
    }

    function setupCreateNew() {
        setupSelectedAccount = "";
        setupCreateNewMode = true;
        document.querySelectorAll("#setup-tree-list .setup-tree-item").forEach((el) => el.classList.remove("selected"));
        const display = document.getElementById("setup-account-name-display");
        display.innerHTML = '<input type="text" id="setup-new-account-name" placeholder="e.g. Assets:Food:Dining" style="width:100%;background:var(--bg-input);border:1px solid var(--accent);color:var(--text-primary);padding:0.4rem;border-radius:4px;font-family:inherit;font-size:0.8rem;">';
        document.getElementById("setup-description").value = "";
        document.getElementById("setup-payees").value = "";
        document.getElementById("setup-alias").value = "";
        document.getElementById("setup-notes").value = "";
        setupRelatedTags = [];
        renderSetupRelatedTags();
        setTimeout(() => document.getElementById("setup-new-account-name")?.focus(), 50);
    }

    function renderSetupRelatedTags() {
        const container = document.getElementById("setup-related-tags");
        container.innerHTML = "";
        for (const tag of setupRelatedTags) {
            const span = document.createElement("span");
            span.className = "multi-tag";
            span.innerHTML = `${escapeHtml(tag)}<span class="multi-tag-remove" data-tag="${escapeHtml(tag)}">&times;</span>`;
            span.querySelector(".multi-tag-remove").addEventListener("click", () => {
                setupRelatedTags = setupRelatedTags.filter((t) => t !== tag);
                renderSetupRelatedTags();
            });
            container.appendChild(span);
        }
    }

    function rebuildSetupRelatedDropdown() {
        const input = document.getElementById("setup-related-input");
        const dropdown = document.getElementById("setup-related-dropdown");
        const query = input.value.trim();

        if (!query) {
            dropdown.classList.remove("visible");
            return;
        }

        const results = [];
        for (const acc of accounts) {
            if (setupRelatedTags.includes(acc)) continue;
            const m = fuzzyMatch(query, acc);
            if (m) results.push(m);
        }
        results.sort((a, b) => b.score - a.score);
        const items = results.slice(0, 10);

        setupRelatedSelectedIdx = -1;

        if (!items.length) { dropdown.classList.remove("visible"); return; }

        dropdown.innerHTML = items.map((item, i) => {
            let h = "", li = 0;
            for (const mi of item.matches) {
                h += escapeHtml(item.target.slice(li, mi));
                h += `<span class="match">${escapeHtml(item.target[mi])}</span>`;
                li = mi + 1;
            }
            h += escapeHtml(item.target.slice(li));
            return `<div class="fuzzy-item" data-index="${i}" title="${escapeHtml(item.target)}">${h}</div>`;
        }).join("");
        dropdown.classList.add("visible");

        dropdown.querySelectorAll(".fuzzy-item").forEach((el, i) => {
            el.addEventListener("mousedown", (e) => { e.preventDefault(); selectSetupRelatedItem(i); });
            el.addEventListener("mouseenter", () => { setupRelatedSelectedIdx = i; dropdown.querySelectorAll(".fuzzy-item").forEach((x, j) => x.classList.toggle("selected", j === i)); });
        });
    }

    function selectSetupRelatedItem(idx) {
        const items = document.querySelectorAll("#setup-related-dropdown .fuzzy-item");
        if (idx >= 0 && idx < items.length) {
            const name = items[idx].title;
            setupRelatedTags.push(name);
            renderSetupRelatedTags();
            document.getElementById("setup-related-input").value = "";
            document.getElementById("setup-related-dropdown").classList.remove("visible");
            document.getElementById("setup-related-input").focus();
        }
    }

    function handleSetupRelatedKeydown(e) {
        const input = document.getElementById("setup-related-input");
        const dropdown = document.getElementById("setup-related-dropdown");

        // Backspace removes last tag when input is empty
        if (e.key === "Backspace" && !input.value.trim() && setupRelatedTags.length > 0) {
            setupRelatedTags.pop();
            renderSetupRelatedTags();
            return;
        }

        if (!dropdown.classList.contains("visible")) {
            // Enter without dropdown: add raw text as tag
            if (e.key === "Enter") {
                const val = input.value.trim();
                if (val && !setupRelatedTags.includes(val)) {
                    setupRelatedTags.push(val);
                    renderSetupRelatedTags();
                    input.value = "";
                }
                e.preventDefault();
            }
            return;
        }

        // Dropdown visible: keyboard navigation
        const items = dropdown.querySelectorAll(".fuzzy-item");
        if (e.key === "Tab" || e.key === "ArrowDown") {
            e.preventDefault();
            setupRelatedSelectedIdx = Math.min(setupRelatedSelectedIdx + 1, items.length - 1);
            items.forEach((el, i) => el.classList.toggle("selected", i === setupRelatedSelectedIdx));
            const sel = dropdown.querySelector(".fuzzy-item.selected");
            if (sel) sel.scrollIntoView({ block: "nearest" });
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setupRelatedSelectedIdx = Math.max(setupRelatedSelectedIdx - 1, 0);
            items.forEach((el, i) => el.classList.toggle("selected", i === setupRelatedSelectedIdx));
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (setupRelatedSelectedIdx >= 0) {
                selectSetupRelatedItem(setupRelatedSelectedIdx);
            } else if (items.length > 0) {
                selectSetupRelatedItem(0);
            }
        } else if (e.key === "Escape") {
            dropdown.classList.remove("visible");
        }
    }

    async function saveSetupAccount() {
        const display = document.getElementById("setup-account-name-display");
        let name;
        if (setupCreateNewMode) {
            const input = document.getElementById("setup-new-account-name");
            name = input?.value.trim();
            if (!name) { showSetupStatus("Enter an account name", "error"); return; }
        } else {
            name = setupSelectedAccount;
            if (!name) { showSetupStatus("Select an account", "error"); return; }
        }

        const payeesRaw = document.getElementById("setup-payees").value.trim();
        const payees = payeesRaw ? payeesRaw.split(",").map((p) => p.trim()).filter(Boolean) : [];

        const data = {
            name: name,
            description: document.getElementById("setup-description").value.trim(),
            payees: payees,
            alias: document.getElementById("setup-alias").value.trim(),
            notes: document.getElementById("setup-notes").value.trim(),
            related: setupRelatedTags,
        };

        try {
            const res = await fetch("/api/setup/account", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data),
            });
            const result = await res.json();
            if (result.status === "ok") {
                showSetupStatus("Saved", "success");
                await loadSetupAccounts();
                if (setupCreateNewMode) {
                    selectSetupAccount(name);
                }
            } else {
                showSetupStatus(result.error || "Error", "error");
            }
        } catch (err) {
            showSetupStatus("Network error", "error");
        }
    }

    function showSetupStatus(msg, type) {
        const el = document.getElementById("setup-status");
        el.textContent = msg;
        el.className = type;
        setTimeout(() => { el.textContent = ""; el.className = ""; }, 3000);
    }

    // Wire up Setup page
    function setupSetupPage() {
        document.getElementById("setup-create-new").addEventListener("click", setupCreateNew);
        document.getElementById("setup-related-input").addEventListener("input", rebuildSetupRelatedDropdown);
        document.getElementById("setup-related-input").addEventListener("keydown", handleSetupRelatedKeydown);
        document.getElementById("setup-save-btn").addEventListener("click", saveSetupAccount);

        document.querySelectorAll(".setup-option").forEach((btn) => {
            btn.addEventListener("click", () => {
                document.querySelectorAll(".setup-option").forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                const opt = btn.dataset.option;
                document.getElementById("setup-accounts-view").classList.add("hidden");
                document.getElementById("setup-journal-view").classList.add("hidden");
                document.getElementById("setup-txn-entry-view").classList.add("hidden");
                if (opt === "accounts") {
                    document.getElementById("setup-accounts-view").classList.remove("hidden");
                } else if (opt === "txn-entry") {
                    document.getElementById("setup-txn-entry-view").classList.remove("hidden");
                }
            });
        });

        // Currency selector
        const TOP_CURRENCIES = ["USD", "EUR", "JPY", "GBP", "AUD", "CAD", "CHF", "CNY", "HKD", "NZD"];
        let selectedCurrencies = [];
        let currencyRates = {};

        async function getJournalCurrencies() {
            let curList = commodities;
            if (curList.length === 0) {
                try {
                    const res = await fetch("/api/commodities");
                    const data = await res.json();
                    if (data.commodities.length > 0) {
                        curList = [...new Set(["USD", ...data.commodities])];
                    }
                } catch (_) {}
            }
            if (curList.length === 0) return ["USD"];
            const fromAccounts = curList.filter((c) => c !== "USD");
            const allCurrencies = ["USD", ...fromAccounts].filter(
                (c, i, a) => a.indexOf(c) === i
            );
            return allCurrencies;
        }

        function renderCurrencyList() {
            const list = document.getElementById("currency-list");
            list.innerHTML = "";
            for (const cur of selectedCurrencies) {
                const row = document.createElement("div");
                row.className = "currency-row";
                row.draggable = true;
                row.dataset.currency = cur;

                row.addEventListener("dragstart", (e) => {
                    e.dataTransfer.setData("text/plain", cur);
                    row.classList.add("dragging");
                });
                row.addEventListener("dragend", () => {
                    row.classList.remove("dragging");
                    document.querySelectorAll(".currency-row").forEach((r) => r.classList.remove("drag-over"));
                });
                row.addEventListener("dragover", (e) => {
                    e.preventDefault();
                    row.classList.add("drag-over");
                });
                row.addEventListener("dragleave", () => {
                    row.classList.remove("drag-over");
                });
                row.addEventListener("drop", (e) => {
                    e.preventDefault();
                    row.classList.remove("drag-over");
                    const draggedCur = e.dataTransfer.getData("text/plain");
                    if (draggedCur === cur) return;
                    const fromIdx = selectedCurrencies.indexOf(draggedCur);
                    const toIdx = selectedCurrencies.indexOf(cur);
                    if (fromIdx === -1 || toIdx === -1) return;
                    selectedCurrencies.splice(fromIdx, 1);
                    const newToIdx = selectedCurrencies.indexOf(cur);
                    selectedCurrencies.splice(newToIdx, 0, draggedCur);
                    renderCurrencyList();
                    updateDefaultCurrency();
                });

                const dragHandle = document.createElement("span");
                dragHandle.className = "drag-handle";
                dragHandle.textContent = "\u2261";
                row.appendChild(dragHandle);

                const label = document.createElement("label");
                label.className = "currency-check-label";
                const cb = document.createElement("input");
                cb.type = "checkbox";
                cb.checked = true;
                cb.dataset.currency = cur;
                cb.addEventListener("change", () => {
                    if (!cb.checked) {
                        selectedCurrencies = selectedCurrencies.filter((c) => c !== cur);
                        delete currencyRates[cur];
                        renderCurrencyList();
                        updateDefaultCurrency();
                    }
                });
                label.appendChild(cb);
                label.appendChild(document.createTextNode(" " + cur));
                row.appendChild(label);

                if (cur !== "USD") {
                    const rate = currencyRates[cur] || "";
                    const rateSpan = document.createElement("span");
                    rateSpan.className = "rate-inline";
                    rateSpan.innerHTML = ` $1.00 USD = `;
                    row.appendChild(rateSpan);
                    const rateInput = document.createElement("input");
                    rateInput.type = "number";
                    rateInput.step = "0.0001";
                    rateInput.className = "rate-input";
                    rateInput.dataset.currency = cur;
                    rateInput.value = rate;
                    rateInput.placeholder = "0.0000";
                    rateInput.addEventListener("input", () => {
                        currencyRates[cur] = rateInput.value;
                    });
                    row.appendChild(rateInput);
                    const curLabel = document.createElement("span");
                    curLabel.className = "rate-cur";
                    curLabel.textContent = " " + cur;
                    row.appendChild(curLabel);
                }

                const removeBtn = document.createElement("span");
                removeBtn.className = "currency-remove";
                removeBtn.textContent = "\u00d7";
                removeBtn.addEventListener("click", () => {
                    selectedCurrencies = selectedCurrencies.filter((c) => c !== cur);
                    delete currencyRates[cur];
                    renderCurrencyList();
                    updateDefaultCurrency();
                });
                row.appendChild(removeBtn);

                list.appendChild(row);
            }
        }

        function updateDefaultCurrency() {
            const nonUsd = selectedCurrencies.filter((c) => c !== "USD");
            const defaultCur = nonUsd.length > 0 ? nonUsd[0] : "USD";
            if (currencySelect) {
                for (const opt of currencySelect.options) {
                    if (opt.value === defaultCur) {
                        opt.selected = true;
                        break;
                    }
                }
            }
        }

        document.getElementById("currency-add-btn").addEventListener("click", () => {
            const inp = document.getElementById("currency-custom-input");
            const code = inp.value.trim().toUpperCase();
            if (code.length !== 3 || !/^[A-Z]{3}$/.test(code)) return;
            if (!selectedCurrencies.includes(code)) {
                selectedCurrencies.push(code);
                currencyRates[code] = "";
                renderCurrencyList();
            }
            inp.value = "";
        });

        document.getElementById("currency-custom-input").addEventListener("keydown", (e) => {
            if (e.key === "Enter") document.getElementById("currency-add-btn").click();
        });

        async function loadSettings() {
            const res = await fetch("/api/settings");
            const data = await res.json();
            if (data.currencies.length > 0) {
                selectedCurrencies = [...data.currencies];
            } else {
                selectedCurrencies = await getJournalCurrencies();
            }
            currencyRates = {};
            for (const [cur, rate] of Object.entries(data.rates)) {
                currencyRates[cur] = rate;
            }
            // Pre-fill missing rates from journal P lines
            for (const [cur, rate] of Object.entries(data.default_rates || {})) {
                if (currencyRates[cur] === undefined) {
                    currencyRates[cur] = rate;
                }
            }
            renderCurrencyList();
            updateDefaultCurrency();
        }

        document.getElementById("setup-settings-save-btn").addEventListener("click", async () => {
            const rates = {};
            for (const cur of selectedCurrencies) {
                if (cur === "USD") continue;
                const val = currencyRates[cur];
                if (val && !isNaN(parseFloat(val))) {
                    rates[cur] = parseFloat(val);
                }
            }
            const payload = {
                currencies: selectedCurrencies,
                rates: rates,
                journal_path: journalPath.textContent,
            };
            try {
                const res = await fetch("/api/settings/save", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify(payload),
                });
                const result = await res.json();
                const status = document.getElementById("setup-settings-status");
                if (result.status === "ok") {
                    // Sync currencies to journal
                    try {
                        await fetch("/api/journal/sync-currencies", {
                            method: "POST",
                            headers: {"Content-Type": "application/json"},
                            body: JSON.stringify({currencies: rates}),
                        });
                    } catch (_) {}
                    status.textContent = "Settings saved";
                    status.className = "success";
                    setTimeout(() => { status.textContent = ""; status.className = ""; }, 3000);
                } else {
                    status.textContent = result.error || "Error";
                    status.className = "error";
                }
            } catch (err) {
                const status = document.getElementById("setup-settings-status");
                status.textContent = "Network error";
                status.className = "error";
            }
        });

        loadSettings();
    }

    // Override switchPage to handle setup
    const origSwitchPage = switchPage;
    switchPage = async function (page) {
        if (page === "setup") {
            currentPage = page;
            viewDashboard.classList.add("hidden");
            viewHistory.classList.add("hidden");
            viewAccounts.classList.add("hidden");
            navLinks.forEach((l) => l.classList.remove("active"));
            document.getElementById("nav-setup").classList.add("active");
            document.getElementById("view-setup").classList.remove("hidden");
            document.getElementById("setup-accounts-view").classList.remove("hidden");
            document.getElementById("setup-journal-view").classList.add("hidden");
            document.getElementById("setup-txn-entry-view").classList.add("hidden");
            document.querySelectorAll(".setup-option").forEach((b) => b.classList.remove("active"));
            const accOpt = document.querySelector('.setup-option[data-option="accounts"]');
            if (accOpt) accOpt.classList.add("active");
            await loadSetupAccounts();
            return;
        }
        document.getElementById("view-setup").classList.add("hidden");
        return origSwitchPage(page);
    };

    // Call init and setup
    setupSetupPage();
    init();
})();
