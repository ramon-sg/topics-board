# topics-board

A panel for the topics of `issue-flow`: what waits for you, what is being worked on and what can start, from your Mac or your phone. In development.

To look at the page with invented data, without reading any repo or opening anything: `npm run dev:page`. It takes any free port; `-- --port 5000` chooses one, and `-- --scene many` shows another case (`usual`, `many`, `quiet` or `empty`).

## On the phone, and at login

- `topics-board link` publishes the panel in your tailnet, only for you, and shows its address and a QR. `topics-board link --off` undoes it. It never touches what else you publish with `tailscale serve`, and never uses `funnel`.
- The panel listens on port 4790 of this computer; `port` in `board.json` changes it.
- `topics-board service install` starts the panel when you log in to your Mac, from a copy of its own in `~/Library/Application Support/topics-board`. Run it again after updating `topics-board`: if the new version does not start, the one before comes back. `service status` says how it goes and `service remove` undoes it.
- The service reads the port of `board.json` when it starts. To change it, run `topics-board link --off`, change it, and then run `service install` and `link` again.
