# Thrice

**The third time is the last time.**

Your AI agents get stuck on questions only your team can answer. You tap an answer. After three equal answers, they stop asking.

![An agent asks if it may use a library with an MIT license. Two buttons: yes and no.](docs/home.jpg)

Free, open source, no paid version. It runs on your own machine.

## Start

You need [Node](https://nodejs.org) 24.2 or newer. There is nothing else to install.

    git clone https://github.com/rickthegreatest/thrice
    cd thrice && npm start

Open http://localhost:3200, make an account, and paste the line you get into your project. It works with Claude Code, Cursor, and anything else that speaks MCP or plain HTTP.

Want to look around first? `npm run seed` makes up a team with eight weeks of history and prints a login.

## What agents ask

| Question | Who knows | What happens after three equal answers |
|---|---|---|
| May I use this library? | Legal | *Yes, when the license is MIT.* AGPL still comes to you |
| May I store visitors' birthdays? | Legal | *No.* A standing no is worth as much as a yes |
| Six tries, $18. Keep going? | Whoever pays | *Keep going, when under $5* |
| Which of these two designs? | Design | Always a person, who picks by looking |
| Someone cancels halfway through the month. What now? | Product | Usually a one-off: the agent gets its answer and moves on |
| Release to customers? | Ops | Always a person |

![Two checkout designs side by side, with a button under each](docs/pictures.jpg)

## How it learns

An agent sends the facts an answer hinges on, such as `license: MIT`. When you give the same answer three times, Thrice looks at what those three questions had in common, and offers to answer the next one for you.

![Three green dots and the question: always yes, when the license is Apache-2.0?](docs/offer.jpg)

It is careful by design:

- Three yeses with nothing in common prove nothing, so there is no offer.
- A question with a fact nobody has seen before goes to a person.
- Deleting, paying, releasing, and everything an agent calls hard to undo always go to a person.
- Every tenth automatic answer comes back to you. Answer differently, and the rule is gone.
- One switch, "Ask me everything", turns it all off.

![The list of rules, each with its facts, its answer and a button to be asked again](docs/handled.jpg)

## Good to know

- **The agent states the facts.** Thrice checks the wording for risky words, but it does not read your code. An agent that calls an AGPL library "MIT" will get the MIT answer. Keep your tests and branch protection on.
- **Agents have to ask.** The line you paste also adds one sentence to `CLAUDE.md`. Smaller models need it.
- **Slack** messages link to the card. You cannot answer inside Slack yet.

## Put it online

    docker build -t thrice .
    docker run -d -p 3200:3200 -v thrice:/data -e BASE_URL=https://thrice.example.com -e CLOSED=1 thrice

Put https in front, and back up `/data`: everything is in one SQLite file. `CLOSED=1` means that after the first account, people need an invite. All settings are in [.env.example](.env.example). Run one copy per database.

## Change it

No build step and no packages. `npm test` runs everything.

| File | Job |
|---|---|
| `src/core.ts` | The rules: what is asked, learned, offered, and never taken over |
| `src/mcp.ts` | What agents see: `ask`, `picture`, `check` |
| `src/server.ts` | Pages, app, agents, live updates |
| `src/auth.ts` | Accounts, invites, agent keys |
| `src/outside.ts` | Slack and email, both optional |
| `public/` | The site and the app |

Ideas and fixes are welcome. Found a security problem? Please report it privately under *Security → Report a vulnerability*.

## License

[MIT](LICENSE). The font, [Gabarito](https://github.com/naipefoundry/gabarito), has its own [open license](public/gabarito-OFL.txt).
