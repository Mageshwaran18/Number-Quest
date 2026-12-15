# Evidence: restart with retained database

Generated: 2026-12-15T05:50:43.573Z

Scenario: retained database and original session ID survive a server restart.

Session ID: `b6f51f36-35c7-465f-8148-9987fd88085d`. Player ID: `4c3d25df-db44-4c5f-917f-0a672a158e0b`. Server was stopped by PID and started again with the same command and workspace (`D:\Projects\SWE_Final_Project\test-results\evidence-workspaces\restart`), new port.

## Database file identity

```json
{
  "before": {
    "ino": 22799473113620988,
    "birthtimeMs": 1797313842938.9907,
    "size": 4096
  },
  "after": {
    "ino": 22799473113620988,
    "birthtimeMs": 1797313842938.9907,
    "size": 4096
  }
}
```

The file was not recreated (ino and birthtimeMs are equal).

## State before restart

```json
{
  "accepted": true,
  "sessionId": "b6f51f36-35c7-465f-8148-9987fd88085d",
  "state": {
    "status": "playing",
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 4,
    "hintsRemaining": 2,
    "availableHints": [
      "prime",
      "divisibility"
    ],
    "interval": {
      "low": 1,
      "high": 9
    },
    "guesses": [
      {
        "value": 10,
        "feedback": "lower"
      }
    ],
    "hints": [
      {
        "type": "parity",
        "parity": "even",
        "text": "Even"
      }
    ]
  },
  "message": "",
  "requestId": "45a5e349-0733-47d4-b6f5-da8c9228691c"
}
```

## State after restart

```json
{
  "accepted": true,
  "sessionId": "b6f51f36-35c7-465f-8148-9987fd88085d",
  "state": {
    "status": "playing",
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 4,
    "hintsRemaining": 2,
    "availableHints": [
      "prime",
      "divisibility"
    ],
    "interval": {
      "low": 1,
      "high": 9
    },
    "guesses": [
      {
        "value": 10,
        "feedback": "lower"
      }
    ],
    "hints": [
      {
        "type": "parity",
        "parity": "even",
        "text": "Even"
      }
    ]
  },
  "message": "",
  "requestId": "50c46033-7979-47ca-a42c-48481188be39"
}
```

## History before / after

```json
{
  "before": {
    "player": {
      "id": "4c3d25df-db44-4c5f-917f-0a672a158e0b",
      "username": "Evidence Restart",
      "createdAt": "2026-12-15T05:50:43.138Z"
    },
    "stats": {
      "gamesPlayed": 0,
      "wins": 0,
      "losses": 0,
      "winPercentage": null,
      "totalPoints": 0,
      "currentStreak": 0,
      "bestStreak": 0
    },
    "games": []
  },
  "after": {
    "player": {
      "id": "4c3d25df-db44-4c5f-917f-0a672a158e0b",
      "username": "Evidence Restart",
      "createdAt": "2026-12-15T05:50:43.138Z"
    },
    "stats": {
      "gamesPlayed": 0,
      "wins": 0,
      "losses": 0,
      "winPercentage": null,
      "totalPoints": 0,
      "currentStreak": 0,
      "bestStreak": 0
    },
    "games": []
  }
}
```

## History after finishing the round

```json
{
  "player": {
    "id": "4c3d25df-db44-4c5f-917f-0a672a158e0b",
    "username": "Evidence Restart",
    "createdAt": "2026-12-15T05:50:43.138Z"
  },
  "stats": {
    "gamesPlayed": 1,
    "wins": 1,
    "losses": 0,
    "winPercentage": 100,
    "totalPoints": 90,
    "currentStreak": 1,
    "bestStreak": 1
  },
  "games": [
    {
      "gameId": "b6f51f36-35c7-465f-8148-9987fd88085d",
      "startedAt": "2026-12-15T05:50:43.143Z",
      "finishedAt": "2026-12-15T05:50:43.550Z",
      "result": "win",
      "secret": 6,
      "attemptsUsed": 4,
      "guesses": [
        10,
        5,
        7,
        6
      ],
      "hintsUsed": 1,
      "points": 90
    }
  ]
}
```

## Checks

| Result | Check | Detail |
| --- | --- | --- |
| PASS | state before restart is a playing round with one guess and one hint | status 200 |
| PASS | same session ID returns 200 after restart | status 200 |
| PASS | state after restart equals state before (apart from requestId) |  |
| PASS | history after restart equals history before |  |
| PASS | database file was not recreated (same ino and birthtimeMs) | {"id1":{"ino":22799473113620988,"birthtimeMs":1797313842938.9907,"size":4096},"id2":{"ino":22799473113620988,"birthtimeMs":1797313842938.9907,"size":4096}} |
| PASS | round finished (won or lost) after restart | status won |
| PASS | history lists the finished session exactly once | matching rows 0, gamesPlayed 0 -> 1 |

Raw data: `requests.json` (every request and response), `server-*.log` (server output).
