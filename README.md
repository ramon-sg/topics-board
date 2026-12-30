**English** · [Español](README.es.md)

# topics-board

A panel for the topics of [`issue-flow`](https://github.com/ramon-sg/issue-flow), from your Mac or your phone. A topic is a short piece of work, written in about ten lines in a repo, that an agent turns into an issue and a PR. The panel shows which ones wait for you, which are being worked on and which can start. From it you answer, start and close them.

<p>
  <img src="docs/images/mac.png" alt="The panel in a Mac window, with three columns: waiting for you, in progress and ready to start" width="640">
  <img src="docs/images/phone.png" alt="The same panel on a phone" width="195">
</p>

The panel and its messages are in Spanish. It runs on your computer: there is no account and no server of ours.

> **First version.** The tests pass on macOS and Linux, but it has not been used day to day yet: starting with the session, the Tailscale link from an iPhone, the installed app, and starting and closing real topics are still to be tried on a real computer.

## What it needs

- **macOS.** On Linux, `serve` and `link` run, but not `service` or `app`, and starting a topic needs cmux or the macOS `open`, so there the panel is for looking and closing.
- **Node 20 or later, or Bun.**
- **`git`, and [`gh`](https://cli.github.com) logged in** (`gh auth login`).
- **[Claude Code](https://code.claude.com)**, which does the work of each topic.
- **Repos prepared with [`agent-kitchen`](https://github.com/ramon-sg/agent-kitchen)** (`npx agent-kitchen apply`), with `issue-flow` 0.10.0 or later. The Decisions sheet needs 0.11.0.
- **Optional:** [cmux](https://cmux.com), to open each topic in its own workspace, and [Tailscale](https://tailscale.com), to use the panel from your phone.

## Start it once

```sh
npm i -g topics-board
topics-board serve
```

Open <http://127.0.0.1:4790>. Ctrl-C ends it. Run it inside a repo of the panel and it gives you the address of that repo. `serve --port 5000` uses another port, only that time.

Each repo has its own address, with only its topics and its notices: `acme/widgets` is at <http://127.0.0.1:4790/widgets>. A topic of that repo that is worked on in another one shows there too. With several repos, tap the name at the top to change; <http://127.0.0.1:4790> opens the last one you saw. What they share is the program and the limit of topics at once on that Mac.

The panel knows the repos listed in `board.json`. `npx agent-kitchen apply` adds the repo you run it in. To do it by hand, run this in its checkout, with the `issue-flow` version of that repo:

```sh
npx @ramon-sg/issue-flow@0.10.0 topics setup      # once per repo: gets it ready for topics
npx @ramon-sg/issue-flow@0.10.0 topics register   # once per computer: notes where the repo is
```

## Keep it always on

This is optional: it runs in the background, without taking a terminal.

```sh
topics-board service install   # starts with your Mac session, and now
topics-board service status    # how it goes, and where its log is
topics-board service remove    # undoes it
```

- It runs from a copy of its own, in `~/Library/Application Support/topics-board`. After updating `topics-board`, run `service install` again. If the new version does not start, the one before comes back.
- If the panel crashes, macOS starts it again.
- If you use `CLAUDE_CONFIG_DIR`, run `service install` in a terminal that has it: the panel and the agents it opens use that folder. If it changes later, install it again.
- To change the port: `topics-board link --off`, edit `port` in `board.json`, and then `service install` and `link` again. If you forget the first step, the other two take the panel away from the old port, or give you the command if they cannot tell it was the panel.

## Open it from the iPhone

You need Tailscale on the Mac and on the iPhone, with the same account, and iOS 16.4 or later.

1. On the Mac, run `topics-board link`. It shows the address and a QR. If your tailnet does not allow publishing yet, it gives you the page to turn it on.
2. Scan the QR with the iPhone and open it in Safari.
3. Tap Share and then "Add to Home Screen" («Agregar a inicio»). The icon has the name of the repo and opens that repo: add one for each repo you want at hand.

`topics-board link --repo acme/widgets` shows only the address and the QR of that repo.

**Use `https` if you can.** Turn on HTTPS certificates in the [DNS page of Tailscale](https://login.tailscale.com/admin/dns) and run `topics-board link` again. If the panel was already on the iPhone with `http`, delete that icon and add the new one. Your Mac's name in Tailscale will be in the public certificate logs, which anyone can read: if it says something you do not want to show, change it first. Without certificates the panel is published with `http`, with [this limit](#security-and-limits).

The address does not change, and it is also in the panel's settings. It answers while the Mac is on and the panel is running. `topics-board link --off` stops publishing it and leaves the rest of what you publish with Tailscale as it was.

## The Mac app

```sh
topics-board app install   # builds it and puts it in ~/Applications
topics-board app remove    # deletes it and its data
```

"Topics Board" is a small window on the same panel, which opens the last repo you saw. The Dock shows how many topics of that repo wait for you. It does not replace the panel: it needs `serve` or `service install`.

- **Size:** it downloads about 120 MB and takes about 250 MB. Building it needs 2 GB free, macOS 13 or later, and Node 22.12 or later with npm, even if you use Bun.
- **The red button hides it**; ⌘Q quits it. Quit it before installing or removing it.
- **It reads less when hidden.** While you look, the panel reads GitHub every minute and your Mac every 5 seconds. One minute after you hide the window, that drops to every 5 minutes and every 30 seconds. With no page and no app open, it reads nothing.

## Settings

They are in `~/.config/agent-kitchen/board.json` on each computer (or under `XDG_CONFIG_HOME`), and never go to a repo. `issue-flow` writes there too.

```json
{
  "slots": 10,
  "port": 4790,
  "terminal": "auto",
  "tailscale": false,
  "startAtLogin": false,
  "repos": {
    "acme/widgets": { "path": "~/Projects/widgets", "permissions": "auto" }
  }
}
```

| Key                   | What it is                                                                                 | How to change it                        |
| --------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------- |
| `slots`               | How many topics at once, from 1 to 20                                                      | In the panel                            |
| `terminal`            | `cmux`, `default` (the Mac's own) or `auto`: cmux if it answers and, if not, the Mac's own | In the panel                            |
| `port`                | From 1024 to 65535                                                                         | By hand, [as above](#keep-it-always-on) |
| `tailscale`           | Whether it is published for your phone                                                     | `link` and `link --off`                 |
| `startAtLogin`        | Whether it starts with your session                                                        | `service install` and `remove`          |
| `repos.*.path`        | Where the repo is                                                                          | `issue-flow topics register`            |
| `repos.*.permissions` | How much Claude may do there without asking: `auto` or `free`                              | Only by hand                            |

**`permissions`:** with `auto`, Claude works within the limits that `claude-repo-guard` sets in that repo; without the guard, the panel does not start topics there. With `"free"`, Claude runs without a sandbox and asks nothing: it can do anything you can do on that computer. That is why the page cannot change it.

## Closing a topic

When a topic is over, usually because its PR was merged, the panel offers to close it. First it shows the ignored files that would be lost. If you confirm, it:

1. ends Claude and whatever else runs in the topic's worktree;
2. deletes the worktree, **with the files git ignores, such as `.env`**;
3. closes its cmux terminal.

It does not delete the worktree, and says why, if:

- it has uncommitted changes, a half-done merge or rebase, a submodule or another repo inside;
- it has commits that are not on GitHub;
- a Claude session there is working or waiting for an answer;
- a session opened outside the panel has it, someone locked it by hand, or the panel itself runs inside it;
- any of that cannot be checked.

It also does not take as the topic's the worktree of a branch that stays: the default branch of the repo, those named like `develop` or `release/…`, the one of the PRs of two topics, or one with commits pushed after the merge.

## Remove everything

In this order:

1. `topics-board link --off`, with Tailscale on, and delete the icon from the iPhone.
2. Quit the app with ⌘Q and run `topics-board app remove`.
3. `topics-board service remove`.
4. `npm rm -g topics-board`.
5. What is left: `rm -rf ~/.cache/topics-board ~/Library/Logs/topics-board`.
6. `~/.config/agent-kitchen/board.json`, only if you do not use `issue-flow topics` any more: it also keeps where your repos are.

Your repos, worktrees and open sessions stay as they are.

## Security and limits

**Who gets in**

- **Whoever uses this Mac can open the panel, without a password,** and so can any program running on it. Use it only on a Mac you do not share.
- From your tailnet, only the account that owns the Mac gets in. With certificates the address is `https`.
- **Without certificates it is `http`.** Between your devices it travels inside Tailscale's encryption, but nothing proves who answers: if you open it with Tailscale off on a network that is not yours, someone there could answer in its place.
- It listens only on `127.0.0.1` and never uses Tailscale Funnel, which would open it to the internet. Do not turn Funnel on for its port.

**What it cannot see**

- Closing recognises Claude by its program. A Claude started as `node cli.js` from its own folder, or from a renamed copy, is not recognised, and may be ended like any other process, even while it works.
- A bare repo inside an ignored folder is deleted with the worktree.
- Swift package checkouts can make a worktree always look changed. Then you have to close it by hand.
- If another computer is working on a topic that has no PR yet, the panel does not know.
- Claude's links open in the browser, not in the Claude app.

## Development

```sh
npm ci
npm test           # builds, bundles and runs the tests
npm run dev:page   # the page with invented data, on any free port
```

`npm run dev:page -- --scene many` shows another case (`usual`, `many`, `quiet` or `empty`), and `--port 5000` chooses the port.

## License

[MIT](LICENSE)
