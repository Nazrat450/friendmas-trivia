# FriendMas Trivia

A party trivia game for a TV/laptop and everyone's phones. Runs as a static site (GitHub Pages).

- **`/`** – players join on their phones with the room code, get a creature, and pick a buzzer sound.
- **`host.html`** – log in, pick a trivia set, show the room code, run the game on the big screen.
- **`admin.html`** – log in and build trivia sets: 4-choice, 2-choice, buzzer rounds, type-in answers (finish the lyrics / name the song / name the artist / anything), Wordle and slides, with pictures, backgrounds and music clips (uploaded audio or a YouTube link).

Up to 20 players. Each takes a selfie when they join (it's their icon for the game) and picks a buzzer sound (83 to pick from, no two the same). The original creatures are still in the code: set `AVATARS` to `'creature'` in `js/config.js` to bring them back.

Editing: every card (question, slide or round) has a card number in the sidebar. Type a new number to move it there, or drag it (the list scrolls when you hold a card near its top or bottom). **↕ Move several** adds tick boxes: tick cards, then drag one of them or type a card number, and they all move together. **↶ Undo move** puts the last move back.

Rounds: add a 🏁 Round in the editor. Points, speed and standings stay hidden until the end of each round, when that round's scoreboard shows: everyone ranked by their points in that round (totals stay hidden until the end). Places are revealed from last up, one at a time, then 1st and 2nd together (phones just say to watch the big screen). The final screen reveals everyone's total from last place up, one at a time, then 3rd on the podium, then 1st and 2nd together (the host can press ⏩ Show all). Totals stay hidden everywhere, phones included, until then. Slides can be set to **award points**: on that slide the host clicks a player to give them the points (click again to take them back). Bonus questions: any question can have one. Players who answer in time get it on their phone on the same countdown (in a buzzer round, whoever gets it right gets it). Explanations: any question can have one; after the answer is shown, Next opens an explanation page with the right answer still marked. Music: questions with a song play it first, then show the question; the host can replay it. MP3s are best, because YouTube can put ads in front of a video. YouTube songs load in the background from the lobby so any ads play out before they're needed.

Wordle: you pick a word (3 to 10 letters) and every player solves it on their phone, with 6 guesses and 4 minutes by default (change the time limit on the card). It plays like Wordle: each guess must be a real word (your word always counts), and tiles turn green (right spot), yellow (in the word, wrong spot) or grey (not in it), with repeated letters only marked as often as they're in the word. The big screen shows everyone's progress as coloured squares without letters. Players who solve it are ranked by fewest guesses, then speed, and scored like other questions. The word list is `words/` (public domain, from dwyl/english-words).

Buzzer rounds: the first buzz plays that player's sound on the big screen and their phone. After a second, a 5-second answer countdown shows on screen; when it runs out, the host is asked whether they got it right. Press **Correct** (C) or **Wrong** (W) at any point. Wrong locks that player out and everyone else can buzz in to steal. **Show Answer** (A) puts the answer on screen first, so after that Wrong ends the question. Type-in answers are auto-marked: case, punctuation and "the" are ignored, and about one typo per 6 letters is allowed. The host can click any answer to flip it.

## How it works

- **Live game:** the host's browser runs the game. The host screen and the phones all connect out to a small room server on Cloudflare (`room-server/`, free Workers plan), which passes messages between them, so players can join from any network. To change it: `cd room-server && npx wrangler deploy`.
- **Saved trivia:** stored as encrypted files in `data/` (key derived from the admin password), so the public repo doesn't reveal answers. On the live site the admin page saves by committing to this repo through the GitHub API.
- **Scoring:** the fastest correct answer is worth `points + step × number of players`, and each slower correct answer one step less (`points + step × (players − speed rank + 1)`). With 5 players that's 150 / 140 / 130 / …, however many get it right, so being the only one right still gets 150. Wrong or no answer scores 0. A buzzer win scores like the fastest answer: `points + step × number of players` (150 with 5 players). Points and step can be changed per question.

## Run locally

```
python server.py
```

On this PC, open the host and admin pages at `http://localhost:8080/…`. Browsers only allow the login's encryption on `localhost` or `https://`, so it won't work at the `192.168…` address. Phones on the same Wi-Fi join at the `192.168…` link, which the host screen shows them. In local mode the admin saves straight into `data/`. Commit those files to publish them.

## Going live (one time)

1. Push this repo to GitHub as `Nazrat450/friendmas-trivia` and enable Pages (Settings → Pages → deploy from `main`, root).
2. Open `admin.html` on the live site, log in, and follow the "connect GitHub" box. Create a fine-grained token that can only access this repo, with **Contents: Read and write**. The token is saved in the repo, encrypted with the admin password.

After that, any computer can open the site, log in, edit trivia and host games.

## Changing the admin password

Log in to Admin and press **🔑 Change password**. It re-encrypts everything in `data/` with the new password and writes the new hash into `js/config.js` (`ADMIN_HASH`) in one save. On the live site, other computers can take a few minutes to see the new password.

The same form sets a security question. **Forgot password?** on the login page asks it, and the right answer shows the password. The password is stored in `data/recovery.json`, encrypted with the answer, so an answer someone could guess makes the password guessable too.

Sound credits: `sounds/CREDITS.md` (all CC0 / public domain).
