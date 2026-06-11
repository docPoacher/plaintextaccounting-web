# hledger-web

A minimal web interface for managing hledger journal files with keyboard-focused data entry.

## Features

- **Quick entry form** with Tab/Enter-focused navigation
- **Fuzzy account autocomplete** (type and Tab/Enter to select)
- **Date navigation** with left/right arrow keys
- **Auto-incrementing transaction IDs**
- **Live charts** (balance, monthly trends, cashflow)
- **Report links** at top for Balance, Income/Expenses, Monthly, Net Worth, Cashflow

## Keyboard shortcuts

- `Tab` - Move to next field / cycle autocomplete suggestions
- `Enter` - Select autocomplete suggestion / submit form
- `Left/Right arrows` (on date field) - Decrease/increase date by 1 day
- `Escape` - Close autocomplete dropdown

## Setup

```bash
cd ~/hledger-web
./run.sh
```

Then open http://localhost:5555 in your browser.

## Configuration

Edit `server.py` to change:
- `JOURNAL_PATH` - Path to your .journal file
- `port=5555` - Port number
