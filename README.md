# JPEQ.AX chart

Live price chart for `JPEQ.AX` (JPMorgan Nasdaq Equity Premium Income Complex ETF) plus a conversation progress board.

## Run

```bash
npm start
```

Open [http://127.0.0.1:43127](http://127.0.0.1:43127).

The chart loads JPEQ.AX history from Yahoo Finance. The progress board shows pending, in-progress, and completed work, and updates in real time over Server-Sent Events.

## API

- `GET /api/jpeq?range=1y` — JPEQ.AX prices for `1mo`, `3mo`, `6mo`, `1y`, `5y`, or `max`
- `GET /api/board` — current conversation board
- `GET /api/events` — live board updates
- `POST /api/tasks` — add a work item
- `PATCH /api/tasks/:id` — move or edit a work item
