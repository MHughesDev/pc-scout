# Private user supervision

Start with [preflight](../../docs/HOST.md). Keep all other collectors stopped and give each family a dedicated persistent profile root. Use the same trusted account for configuration, code and storage. The renderer only prints examples. From the repository root, review output locally.

```sh
node ops/host/render.mjs linux /opt/node /opt/pc-scout/apps/server /srv/scout/config/publications.json
```

```powershell
node ops/host/render.mjs windows C:\Node\node.exe C:\Scout\apps\server C:\Scout\config\publications.json
```

The Windows task is disabled. Windows ACL verification remains pending. Linux user services start with the user manager. Availability across logout depends on host configuration. No service is installed. Supply saved-search opt-ins and reviewed provider credentials through a private host environment. Keep them out of templates, shell history and logs.

Only after separate approval, from apps/server, the foreground command is `node --import tsx src/host/supervisor.ts --supervise /srv/scout/config/publications.json`. It can make live calls. The parent rereads the private file before each launch and the child independently checks it. Remove grants to prevent a later pass. To stop an active pass send SIGTERM and wait for both processes. An unsafe preflight, failed lock or withdrawn grant means hold, exit 2. Resolve the cause before restarting. Never delete a lock file. Independent OS locks exclude a surviving child from maintenance and prevent overlapping passes after parent loss.

Saved work wakes every five minutes, publication checks every fifteen. The underlying source clocks, caps, cooldowns and consent still apply. Deadlines are 150 and 510 seconds with ten additional seconds before a hard stop. Failure delays double from 10 to 300 seconds. After a crash inspect the scheduler, reservations and WAL before any manual recovery. Stop both services for backup. A last completion older than the recorded delay plus the deadline and grace is a reason to investigate. A heartbeat is never a source check. A hung process is reported only after it exits.

The offline tests inject two crashes, then idle, then revoke consent. Three launches, delays of 10, 20 and 900 seconds, zero duplicate starts. They hold a lock across an old heartbeat, terminate the fake owner and reacquire it. A one-millisecond test deadline and immediate cancellation exercise shutdown. Log rotation keeps two 65,536-byte files at most, plus a private atomic heartbeat. No child output, routes or credentials enter these logs. Real reboot and unattended operation remain untested.
