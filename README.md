# WhatsApp Trading Tutor Bot

A WhatsApp chatbot built with [Baileys](https://github.com/WhiskeySockets/Baileys) that teaches people how to trade forex and cryptocurrency.

- **Primary AI:** Groq (`openai/gpt-oss-120b`)
- **Fallback AI:** OpenRouter (used automatically if Groq errors out or is rate limited)
- **Internet search:** Tavily (the AI calls it when it needs current prices, news or anything it is unsure about)
- **Dashboard:** a small page with the QR code, no username or password

## Setup

Requirements: Node.js 20 or newer, and `git` installed (Baileys pulls one dependency from GitHub).

```bash
npm install
cp .env.example .env     # then paste your Groq, OpenRouter and Tavily keys into .env
npm start
```

Open **http://localhost:3000**, then on your phone go to WhatsApp > Settings > Linked devices > Link a device and scan the QR code. Once the dashboard says **Connected**, message the number from any other WhatsApp account.

The login session is saved in `auth_info/`, so you only scan once. Keep that folder on a persistent disk if you deploy somewhere.

## What the bot does

- **Greetings** ("hi", "hey", "hello", "good morning", and similar short greetings) get: `Hey <their WhatsApp name>!` plus the bot's role and what it can do.
- **Anything else** goes to the AI, which teaches at the user's level in short WhatsApp-friendly messages. It remembers the last 14 messages of each chat.
- **Commands:** `/help` or `/start` shows the intro again, `/reset` clears that chat's memory.
- Groups, broadcasts and your own messages are ignored. Voice notes and images get a polite "text only" reply.

## Configuration (.env)

| Variable | Purpose |
| --- | --- |
| `GROQ_API_KEY`, `GROQ_MODEL` | Primary AI. Default model `openai/gpt-oss-120b` (use `openai/gpt-oss-20b` for faster, cheaper answers). |
| `GROQ_REASONING_EFFORT` | `low`, `medium` or `high`. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Fallback AI. Default `openai/gpt-oss-120b`. |
| `TAVILY_API_KEY` | Enables internet search. Without it the bot still works, just without live lookups. |
| `BOT_NAME` | Name the bot introduces itself with. |
| `PORT` | Dashboard port (default 3000). |

## Project layout

```
src/index.js    web server + starts the bot
src/bot.js      Baileys connection, QR, message handling
src/ai.js       Groq -> OpenRouter fallback, tool calling
src/search.js   Tavily search
src/prompt.js   teaching prompt, greeting detection and reply
public/index.html   QR dashboard
```

## Important notes

- **The dashboard has no login, as requested.** Anyone who can open the URL while the QR is showing could link their own WhatsApp to the bot, and anyone can press Disconnect. Keep it on localhost, or put it behind a firewall or VPN, or add a reverse-proxy password if you host it publicly.
- Baileys is an unofficial library. WhatsApp can restrict numbers that behave like spam, so use a dedicated number, don't message people who haven't contacted you first, and avoid bulk sending.
- The bot is for education only. The prompt tells the AI not to give signals or promise profits, but you remain responsible for what it says to users.
