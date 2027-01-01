# NickSeer 🎬

A modern, self-hosted discovery hub and request manager for **Plex** & **Jellyfin** — featuring multi-server Plex synchronization, personalized recommendations, Box Office charts, AI taste curation, live streaming telemetry, and seamless one-click requests to **Radarr** & **Sonarr**, wrapped in a sleek Netflix/Apple-inspired UI.

> 🔒 **Security Notice:** This repository contains **NO personal data, tokens, or API keys**. All credentials (Plex, TMDB, Radarr, Sonarr, Tautulli, SABnzbd, etc.) are entered interactively in the web UI upon first launch and saved exclusively to your local `./config/` directory — never in this repository or Docker image.

---

## 📸 Screenshots

<p align="center">
  <img src="docs/screenshots/desktop-home.jpg" alt="NickSeer home page on a computer: the menu on the left, a featured title with its artwork, then Trending Movies with the first one open wide" width="800" /><br />
  <sub>Home: the menu on the left, the slideshow, then Trending Movies and Trending Series.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/home-for-you.jpg" alt="Picked for you with Breaking Bad and four more titles, and Because you watched with a tab for each title" width="800" /><br />
  <sub>Home, for each person: Picked for you says why, and Because you watched lets you choose the title.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/movies.jpg" alt="Movies page: the number one trending movie with its artwork, the next five beside it, and a picture for each genre" width="800" /><br />
  <sub>Movies: what is trending, a picture for every genre, and collections with one film to go.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/collections.jpg" alt="Collections with their artwork: The Matrix, John Wick, The Lord of the Rings and The Dark Knight, each with the films you have and the missing ones" width="800" /><br />
  <sub>Collections: what you have, what is missing, and one tap to request it.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/tv.jpg" alt="TV page with the menu on top: the number one trending series with its artwork, the next five beside it, a picture for each genre and series with one season missing" width="800" /><br />
  <sub>TV, here with the menu on top: what is trending, genres and series that one season would complete.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/ready-to-watch.jpg" alt="Ready to watch: series from the library with the next episode, the seasons already seen and the ones that wait" width="800" /><br />
  <sub>Ready to watch: your own list, from the episode you are at.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/missing-seasons.jpg" alt="Not in library: series with their artwork, a poster for each season you have and a plus on the missing ones" width="800" /><br />
  <sub>Not in library: the seasons you have, the ones you do not, and one tap to request them.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/movie-page.jpg" alt="Movie page for Harry Potter and the Philosopher's Stone with poster, trailer button, ratings, facts and its collection" width="800" /><br />
  <sub>Movie page: trailer, ratings, facts, studio logos and the whole collection.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/box-office.jpg" alt="Box Office page: the three best earning movies of the weekend on a podium, the others as cinema tickets" width="800" /><br />
  <sub>Box Office, this weekend: who earned what, who went up or down, and what you already have.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/box-office-all-time.jpg" alt="Box Office page, All time: Avengers: Endgame, Avatar and Spider-Man on the podium and the next movies as tickets" width="800" /><br />
  <sub>Box Office, all time: the worldwide top 20, with a button for what you do not have.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/actor-page.jpg" alt="Actor page for Tom Hanks with photo, facts, biography and his movies" width="800" /><br />
  <sub>Actor page: everything they made, ready to request.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/library.jpg" alt="Library page, Titles: a title open with its size, quality, plays and the people who watched it" width="800" /><br />
  <sub>Library: what you have, how much space it takes, and who watched it.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/not-finished.jpg" alt="Library page, Not finished: cards with the artwork of each title and, for each person, their picture, a bar and what is left" width="800" /><br />
  <sub>Library, Not finished: what each person started and how much is left.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/live-streaming.jpg" alt="Live Streaming page: three people watching now, each with their picture, player, progress and quality" width="800" /><br />
  <sub>Live Streaming: who is watching now, on what, and how much is left.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/your-year.jpg" alt="Your year page: about 20 days of watching, a bar for each month and the series with the most time" width="800" /><br />
  <sub>Your year: your own watching in days, month by month.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/phones.jpg" alt="Three phones showing Picked for you, the Movies page and Live Streaming" width="800" /><br />
  <sub>On the phone: install it like an app.</sub>
</p>

<sub>Artwork and titles are provided by TMDB and belong to their respective owners. Library and request status in these pictures is sample data.</sub>

---

## ✨ Key Features

### 👑 1. Multi-Server Plex Integration & Ownership Verification
- **Multi-Server Detection:** Seamlessly switches between your owned servers and invited/shared friend servers with instant library section re-scanning.
- **Connect Plex by signing in:** sign in with your Plex account, in the first setup or in Settings, and NickSeer finds your server and gets its token for you. You can still type the address and token yourself.
- **Selective Library Sync:** Choose exactly which movie and TV libraries to scan for ownership and exclude shared friend libraries.
- **Universal IMDb & TMDB Badges:** High-contrast yellow `[IMDb]` scores and secondary `[TMDB]` ratings on all posters and detail modals.
- **IMDb ratings with the poster:** the score is already on the poster when it slides into view, also when you scroll fast. A movie and a series never share each other's score.
- **Trakt, both ways:** each person can connect their own [Trakt](https://trakt.tv) account from the menu under their picture. *Seen it* then goes to their Trakt history, and what they watched on Trakt is not suggested on their Home any more. An admin adds one free Client ID in Settings first. NickSeer uses Trakt but is not endorsed or certified by Trakt.
- **AI reasons under the poster:** AI Suggestions shows the title and the full reason below each poster, so the artwork stays clear.
- **Ask in your own words:** type what you feel like watching on AI Suggestions, such as *"a funny movie under two hours that I already have"* or *"that film where a man lives the same day again and again"*. The answer is posters with a short reason. NickSeer shows the filters it understood, and you can take any of them off. You can mix an actor with subjects, as in *"a movie with Tom Hanks for Christmas and a train"*: what fits all of it comes first, also when you have already seen it.
- **What you ask for is what you get:** ask for *"world war 2 movies"* or *"christmas movies"* and every answer is about that. Each poster says why it is there. When only some titles have everything you asked for, they come first and NickSeer tells you. When nothing fits, it says so.
- **Quick picks:** *Under two hours*, *Something different*, *Best I already have* and *Surprise me*. They use your own history and library, and work without any AI.
- **Watch together:** choose who is on the sofa and get movies and series that suit all of you and nobody has seen. Each person joins by themselves first and can stop at any time.
- **Movies and series together:** AI Suggestions shows both by turns, unless you ask for one of them. Each poster says *In library* when you already have it, or *Requested* when it is on its way.
- **Movies page in four parts:** *Discover* shows what is trending, a picture for each genre and collections with one film to go. *Browse* has every movie, with filters for genre, years, IMDb score, length, and what you have or have not seen. *Top 250* is the IMDb list with how many you have and have seen. *Collections* shows which ones you can finish.
- **TV page in five parts:** *Discover* shows what is trending, a picture for each genre and series with one season to go. *Browse* has every series, with filters for genre, years, IMDb score, still running, ended or miniseries, and what you have or have not started. *Top 250* shows how many of the best series you have. *Ready to watch* is your own list: the series in your library with episodes you have not seen, what you are in the middle of first, and one tap to open them in Plex. *Not in library* compares your library with every season that is out, and you request one season or all of them.
- **You see the page at once:** while a page loads, you see its shape instead of an empty screen.
- **Up-to-date IMDb ratings:** scores come from the ratings file IMDb publishes every day, so new releases show theirs too. No key or account is needed. Information courtesy of IMDb (https://www.imdb.com), used with permission, for personal and non-commercial use.
- **Box Office:** two lists, This weekend and All time, each with the top three on a podium and the rest as cinema tickets. See what every movie made, who went up or down, and what you already have, and request the rest with one tap. Choose the country in Settings.
- **Box office places on a movie's page:** a movie in the weekend top 10 shows its place, such as #3 this weekend, and one in the worldwide top 20 of all time shows it beside its revenue. Tap either to open that list. The figures come from Box Office Mojo and keep themselves up to date.
- **A Home page for each person:** suggestions come only from what that person has watched, requested or put on their Plex watchlist, never from anyone else on the server. The latest things they watched count most, and the page changes every day. Works with Tautulli, Plex, or both together.
- **Ready to watch:** titles already on your Plex that you have not seen. It uses Plex's own watched marks for the server owner and for everyone who signs in with Plex, and the watch history for the others.
- **Your year:** days of watching, favourite genres, the series you gave the most time and the actors you saw the most, for each year. It is in the profile menu and only you can open yours.
- **Home in blocks:** Trending Movies, Trending Series, Picked for you with the reason, Because you watched (choose the title), and Ready to watch by length (under 2 hours, short series). Rest the mouse on a poster, or tap it on a phone, and it opens wide with its buttons. Prefer the plain rows? *Settings > General > Home page* brings them back.
- **New and coming titles too:** about one in five suggestions is a movie or series that just came out or comes in the next months, marked *New* or *Coming* with the date. Only ones that fit what you watch.
- **Yes or no:** ten titles a day to answer with a button or a swipe: I want this, Seen it or Not interested. Home learns from your answers. Saying yes keeps the title in a list and never sends a request by itself.
- **Pick titles you like:** new people choose a few movies and series they enjoyed, and Home is personal from the first day.
- **Not interested and Seen it:** two buttons on the titles suggested to you, on Home and in AI Suggestions. NickSeer stops suggesting that title to you. *Seen it* is also on the IMDb Top 250 lists, so you can mark what you watched before Plex, and it helps your suggestions. Press again to undo.
- **Top 10 by streaming service:** the Streaming tab shows Netflix's own weekly Top 10 for your country, and the most popular titles on Disney+, Prime Video, HBO Max and Apple TV+ according to TMDB. A movie or series on one of these lists shows its place on its page; tap it to open the list.
- **Search titles and people:** the search bar finds movies, TV shows, actors and directors. Matching people appear in their own row above the titles — tap one to open their page and filmography.
- **Search box at the top:** always in the same place on a computer, above every page.
- **Menu on the left or on top:** on computers, tablets and TVs everyone chooses their own place for it, in the profile menu or in *Settings › General*. On the left every page has its own icon and name. Close it to icons only when you want more room, and NickSeer remembers. Admins see how many people are watching and how many requests wait. Phones keep the bar at the bottom.
- **Fits every monitor:** letters, posters and windows grow with the screen, from a small laptop to 4K.
- **Own fonts:** NickSeer serves its own fonts, so the page opens right away and nothing is asked from Google Fonts.

### 📱 2. Native Mobile App Experience (PWA) & Cloudflare Ready
- **Installable PWA (iOS & Android):** Add to Home Screen to run NickSeer as a full-screen native standalone app with zero browser URL bar or browser chrome.
- **Sleek Minimalist Navigation:** Modern vector SVG bottom navigation bar with Apple TV / Netflix styling.
- **Overseerr-Style Season Selector:** Interactive season request table with individual episode counts, master toggles, and smooth bottom-sheet modals. Each season shows its real status — **Available**, **Partially available**, **Requested** or **Pending approval** — from Plex, Sonarr and the approval queue, and only the seasons you don't have yet start selected.
- **Swipe-to-Dismiss Sheets:** Detail, person and request sheets can be dragged down to close, with the backdrop fading as you drag.
- **Pull to Refresh:** pull down from the top of any list view to reload it.
- **Tabs that behave like an app:** each tab remembers where you were scrolled to, tab changes cross-fade, and tapping the tab you are already on jumps back to the top.
- **Portrait artwork on phones:** the slideshow uses the tall poster on small screens, placed below the top bar so faces are not hidden behind it.
- **Tap the slideshow on phones:** the slideshow has no buttons in the way. It shows a clean poster with the title's own logo, and says *In library* or *Requested* next to the rating. Tap the picture for the trailer, the details and the request button, or swipe for the next one.
- **New episodes for you:** a message on your phone when a series you really watch gets a new episode on Plex. One message per series, none at night, and you can switch it off in the profile menu.
- **Share sheet:** share any title from its detail sheet with the native iOS / Android share menu.
- **Opens Plex and IMDb apps (iPhone / iPad):** "Open in Plex" and IMDb links open the installed app on that title, and fall back to the web page if the app is not installed.
- **Studio logo beside the title:** the streaming service / studio logo on a title's detail sheet sits right next to its name.
- **Open in Radarr / Sonarr (admins):** a title's detail sheet has an "Open in Radarr" (movies) or "Open in Sonarr" (series) button that jumps straight to that title in Radarr or Sonarr, next to the "Open in Plex" button. It uses the Radarr / Sonarr address from Settings, so it opens wherever that address is reachable (usually your home network).
- **App icon badge:** admins see the number of requests waiting for approval on the Home Screen icon.
- **Updates itself:** the installed app notices when a newer version is deployed and reloads at a safe moment — no need to close and reopen it.
- **Tuned for real phones:** posters are requested at the size they are actually drawn, long rails are capped on small screens, and rating badges are painted only for cards near the viewport — together these cut decoded image memory on the Movies/TV tabs by roughly 75% and keep scrolling at a steady frame rate.
- **Consistent Press Feedback:** a single motion system across every button, chip and nav item — 48px minimum touch targets, one spring curve, and a full `prefers-reduced-motion` fallback.
- **Cloudflare Tunnel Hardened:** Real client IP extraction (`CF-Connecting-IP`), brute-force login rate limiting, security headers, and 24-hour CDN edge caching for static assets.

### 🤖 3. AI Taste Curation (Local LLM & OpenAI)
- **Deep Taste Profiling:** Analyzes your Plex / Tautulli 60-day watch history to determine core genres, dramatic tone, and narrative depth.
- **Smart Filtering:** Intelligent genre affinity scoring automatically filters out children's cartoons, kids' TV, and concert films for viewers who primarily watch mature prestige dramas and thrillers.
- **Contextual Justifications:** Every recommendation includes a concise 4-6 word AI reason (e.g. *"Gritty crime saga with intense drama"*).
- Supports **Ollama**, **llama.cpp**, **LM Studio**, and **OpenAI (GPT-4o-mini)**.
- A local AI server that needs a key (llama.cpp `--api-key`) gets its own **Local server key** setting; your OpenAI key is never sent to it.
- **Choose your AI:** your own server, **Claude**, **OpenAI**, **Gemini** or **OpenRouter**, each with its own key and model. Keys stay on your NickSeer server.
- **You see what is sent:** a typed question goes to the AI by itself, without your name or history. AI-ranked suggestions send the titles you watched lately, never names. With your own server at home, nothing leaves the house.
- **Made for small home servers too:** your own AI gets a shorter list and one request at a time, so it can finish without a graphics card.

### 🎨 4. Authentic Official Brand Vector Assets
- **Exact Official SVGs:** Directly integrated from official GitHub repositories for **Radarr**, **Sonarr**, **Tautulli**, **Plex**, **SABnzbd**, **Gluetun**, and major streaming platforms (**Netflix**, **Disney+**, **Prime Video**, **Max**, **Apple TV+**, **Paramount+**).

### 👥 5. Netflix-Style Multi-User Profiles & RBAC
- **"Who's Watching?" Profile Picker:** Switch between family profiles seamlessly.
- **Role-Based Access Control (RBAC):** Admin users manage users, approvals, and server settings. Standard user accounts (family/friends) are automatically restricted from viewing backend configurations, server hostnames, or other users' request history.
- **Sign in with Plex:** One-click Plex OAuth authentication that auto-provisions user profiles — only for the owner of your Plex server and the people it is shared with; any other Plex account is refused. Works from phones and the installed Home Screen app as well as desktop.
- **New sign-in page:** Plex comes first, with a passkey or a password as the other ways in.
- **Welcome for new people:** the first time someone signs in, a short page shows what they can do. It appears once.
- **Sign in with Face ID / Touch ID / Windows Hello:** after signing in once, add a passkey from the profile menu and use your device's unlock from then on. Requires the site to be served over https.
- **Profile rules:** admins see every profile and can browse as any of them; standard users only ever see and use their own. The list of accounts is not shown to anyone who is signed out.
- **View as a user:** when an admin picks a standard user's profile, NickSeer switches to that user for real — same Home, same request window, and requests go into the approval queue under their name. A "Back to <admin>" button, always in view, returns to the admin account without signing in again. The view-as session cannot change that user's sign-in or notification devices, and it ends after 12 hours. If the device belongs to that person, choose "This device belongs to …" instead: it signs them in there and signs the admin out, so there is no way back to the admin account from there. Useful for family members with a local Plex account, who have no Plex sign-in of their own.

### 📥 6. Request Management & Approvals Workflow
- **Automated Routing:** Automatically checks Plex library availability; if missing, routes requests directly to Radarr (Movies) or Sonarr (TV).
- **Admin Approvals Queue:** Dedicated tabs (`⏳ Pending`, `✓ Approved`, `✕ Declined`, `All`) with live badge counts and inline request editing (*quality profiles, root folder paths, tags*).
- **Report a problem:** wrong subtitles, no sound or a bad picture? Press the button on a title you own. The admins get a message, and you hear back when it is solved.
- **Library page (admins):** every movie and series on your Plex with its size, quality, when it was added, how often it was played and when it was last watched. See what nobody ever watched, what has not been touched for months or years, and which titles take the most space. Works with Tautulli, Plex, or both together.
- **Who watched it (admins):** each title in the Library shows the people who watched it with their Plex picture, how far they got, how long they watched and when they last did. The first page shows who watches the most. Only admins can see this.
- **Not finished (admins):** every movie and series somebody started and did not finish, for everyone on the server. Each card shows the person with their Plex picture, how much is left and when they last watched. Choose one person, only movies or series, or what was left more than six months ago.
- **Duplicates (admins):** titles you have twice, with every file's quality, size and full path, and which one Radarr or Sonarr uses. NickSeer only shows them and never deletes a file.
- **Simple requests for users:** non-admin users pick a quality — **4K Ultra HD**, **Full HD 1080p** or **Any** — and whether it's a Movie or Documentary (TV Series or Docuseries for shows). They see one total of free storage instead of your folders and profiles. NickSeer suggests the matching profile (4K → your 4K HDR profile, 1080p → your 1080p MID profile) and sends documentaries to your documentaries folder; you see the picks as coloured tags in Requests and can change the suggestion before approving.

- **Watchlist requests:** when a Plex friend adds a movie or series to their Plex watchlist, it can appear in your approval queue under their name. You choose who is included in Settings → Watchlist requests, and nothing downloads until you approve it. Titles you already have, or that were already requested or declined, are skipped. Friends don't need to do anything, as long as their watchlist is visible to friends.

### 🤖 7. Overseerr API Compatibility & Requestrr Discord Bot
- **Full `/api/v1` Emulation:** Built-in drop-in Overseerr API compatibility layer allowing tools like **Requestrr** to interact directly with NickSeer.
- **Requester Attribution:** Maps external user IDs (`X-API-User`) directly to corresponding local NickSeer user accounts.
- **Radarr & Sonarr Webhooks:** Ingests media import/download webhooks at `/api/v1/webhook` to automatically mark items as `Available` in real time.
- **Authenticated by default:** both surfaces require a shared secret — see [Connecting Requestrr, Radarr & Sonarr](#-connecting-requestrr-radarr--sonarr).

### 📊 8. Overseerr Movie & Series Metadata Hub
- **Movie & Series Page:** full-resolution artwork with the poster beside it on every screen, phones included, the trailer one tap away, and real logos for the streaming service, studios, IMDb, TMDB, Plex, Radarr and Sonarr. One main button: **Open in Plex** when you have the title, **Request** when you don't. Series list every season with what you have, what is requested and a **Request** button for each missing one. A season that is still airing shows how much of it you have, such as *2 of 8 episodes*.
- **Rich Technical & Financial Data:** Embedded metadata block directly in the details modal showcasing TMDB Status, Formatted Release Date (with ticket icon), Worldwide Revenue, Production Budget, Original Language, Production Country with flag emoji, and Studio name.
- **One clean design everywhere:** the same lettering, colours and simple layout on every page, from Home and Collections to the request window, Live Streaming, System Info, Settings and sign-in, on desktop, tablet and phone. Prefer the earlier look? An admin can switch all of NickSeer back under *Settings › General › Design*.
- **Easy settings:** one page per service with plain explanations, and a list that shows at a glance what is not set up yet. On a phone it works like the phone's own settings: pick a page from the list, change it, go back.
- **Cast & Crew Pages:** tap anyone in a title's cast to open their page. Their photo, age, birthplace and an expandable biography sit beside a grid of everything they have worked on. Tabs switch between what they are *known for*, what you already have, all titles, films, series, what is *coming up* (with its release date, or none yet) and their work *behind the camera*. Every title shows its rating and whether it is in your library or requested, with a **Request** button when it is neither, and lists sort by newest, oldest, most popular, top rated, lowest rated or A–Z. Back returns to the same tab at the spot you left. "Known for" is ranked by real roles: talk-show and guest appearances are left out, and directors and writers lead with the work they made.
- **Directors too:** under the cast, every movie shows its director, and every series shows who created it and who directed most of its episodes. Tap one to open the same full page an actor has, with a *Directed* tab you can sort by rating. Someone who both acts and directs opens on what they directed.

### 🔔 9. Automated Notifications (Telegram & Discord) & Hardware Telemetry
- **Instant Alerts:** Dispatches rich notification cards to **Telegram** and **Discord** for request events (Pending, Approved, Declined, Available).
- **Push notifications to your phone:** turn them on from the profile menu. Admins are told about new requests; requesters are told when theirs is approved, declined or available. No third-party service or account is needed. On iPhone this requires the app to be installed to the Home Screen (iOS 16.4 or later).
- **Host Telemetry & Monitoring:** Live CPU utilization, thermal sensor monitoring, RAM telemetry, and sustained temperature threshold alerts.
- **Live Streaming with faces (admins):** *Now Watching* shows each person with their Plex picture, the player, the place, how much is left and the quality. *Stats* shows who watched the most and who watched each popular title. *History* goes day by day, and you can press a person to see only theirs.
- **Where people are watching from:** the details of a live or past stream show the viewer's approximate place (city, region and country), or *Home* when they are on your own network. It is looked up through your own Tautulli from their internet address, so a VPN or mobile connection can show a different place.
- **System Info at a glance:** processor, memory, storage and NickSeer itself side by side, and a health list with each service's own logo that says in words when one has a problem.
- **What's using CPU & RAM:** tap the CPU or RAM card in System Info to see every running container with its CPU share and memory, sorted by CPU or RAM, highest or lowest first. Optional: it needs read access to Docker's statistics (see the commented lines in `docker-compose.yml`).

### 🎬 10. Movie Collections & Franchise Browser
- **Collections on the Movie Page:** a film that belongs to a collection shows the whole collection: its artwork, how many of the films you have, every film in release order with its status and rating, and one button to request the missing ones.
- **Collections page:** each collection with its artwork, a bar with the films you have, and the missing ones ready to request, one by one or all together. Open one to see every film in order with its year, rating and box office. Admins also see who watched each film.

### 🗓️ 11. Coming Soon by Streaming Service
- **"Coming to…" rows:** upcoming series and films for each streaming service available in your region, built from the service's own networks and studios — new series first, then returning series with new episodes on the way.
- **Status at a glance:** posters and the slideshow show *Requested* or *In Library* straight away, without opening the title.
- **Widescreen slideshow on desktop:** artwork is shown whole at its own shape with soft faded edges, rather than cropped to fill the window.

---

## 🚀 Quick Start (Docker Compose)

### 1. Recommended `docker-compose.yml`

```yaml
version: "3.8"

services:
  nickseer:
    image: ghcr.io/nicklnn/nickseer:latest
    container_name: nickseer
    restart: unless-stopped
    ports:
      - "5056:5056"
    environment:
      - TZ=Europe/Athens
      - PUID=1000
      - PGID=1000
    volumes:
      - ./config:/config   # Persists all settings, API keys & user accounts
      # Hardware sensors for accurate Live Streaming thermals & NAS RAM telemetry
      - /sys/class/thermal:/sys/class/thermal:ro
      - /sys/class/hwmon:/sys/class/hwmon:ro
      - /proc/meminfo:/host/proc/meminfo:ro
```

### 2. Launch Container
```bash
docker compose up -d
```

### 3. Complete First-Run Setup
1. Open your browser and navigate to **`http://<your-server-ip>:5056`** (or your Cloudflare Tunnel domain).
2. **Sign up.** Press **Sign up with Plex** using the account that owns the server, or choose a name and password. You become the admin, and from then on NickSeer asks people to sign in.
3. The **First-Run Setup Wizard** then guides you through connecting:
   - **Plex** (already done if you signed up with Plex): choose the libraries to use
   - **TMDB API Key** (Free from [themoviedb.org](https://www.themoviedb.org/settings/api))
   - *(Optional)* **Radarr**, **Sonarr**, **Tautulli** and **SABnzbd**
4. *(Optional)* Add **Gluetun**, **Ollama**, Telegram, Discord and Requestrr later in **Settings**.

Each step is checked and saved as you go, so you can close the page and continue later. Sign up before you make NickSeer reachable from the internet: the first person to sign up becomes the admin.

---

## 🔌 Connecting Requestrr, Radarr & Sonarr

Both machine-to-machine surfaces are **authenticated**. They used to be open to anything that
could reach the host, which meant anyone on your network could mark requests available and
trigger your Telegram/Discord notifications. Each now requires a shared secret.

Both secrets are generated automatically on first boot. To read them at any time, open
**Settings → Requestrr → Integration secrets**, where NickSeer shows:

- the **API key Requestrr must send**, including which of the two possible sources is actually
  in effect, and
- a **ready-to-paste webhook URL** with the token already appended, built from the host you are
  currently using — so it is correct over LAN, a tunnel or a domain.

Both have a Copy button, and either can be regenerated in place if it leaks. (They are also
printed once to the container log at first boot and stored in `config/settings.json`, but you
should not need either.)

### Requestrr (and any Overseerr-compatible client)

Point it at NickSeer and give it the API key as the **`X-Api-Key`** header:

| Setting | Value |
|---|---|
| Hostname / IP | your NickSeer host |
| Port | `5056` |
| API Key | the value shown under **Integration secrets** in Settings |

> **Note the precedence.** NickSeer accepts `services.overseerr.apikey` first and falls back to
> `api.key`. If both exist, the Overseerr one wins — using the other returns `403 Forbidden` on
> every route.

### Radarr & Sonarr webhooks

In **Settings → Connect → Webhook**, set the URL with the token appended:

```
http://<your-nickseer-host>:5056/api/v1/webhook?token=<your webhook token>
```

Settings shows this URL fully built — copy it rather than assembling it by hand.

Method `POST`. An `X-Webhook-Token` header works too, if you prefer keeping the secret out of
the URL.

Recommended triggers: **On Grab**, **On File Import**, **On File Upgrade**. The **Test** button
returns `{"ok":true,"status":"ignored"}` — that is success; only real `Download` events change
state.

<details>
<summary>Diagnosing a connection that will not authenticate</summary>

Set `REQUESTRR_DEBUG=1` in the container environment and restart. Every `/api/v1` call is then
appended to `requestrr_debug.log` with its method, URL and body, so you can see exactly what
the client sends — or confirm that nothing arrives at all. Turn it off afterwards: it is an
unbounded file and records request bodies in plaintext.

</details>

---

## 🧪 Development

```bash
npm test                          # offline, dependency-free unit suite
node test/sandbox/server.mjs 5099 # UI sandbox at http://127.0.0.1:5099
node test/sandbox/server.mjs 5099 --real-art   # same, with real TMDB artwork (for screenshots)
node test/sandbox/setup.mjs 5096  # first setup and sign-in, on an empty throwaway config
```

The **sandbox** serves the real `public/` directory against a fixture API so front-end changes
can be exercised in a browser without touching a live install. It deliberately does *not* boot
`server/index.js` — that starts hardware monitoring and can dispatch real Telegram/Discord
alerts. It reads no config, opens no connection to Plex/Radarr/Sonarr, and generates its
posters locally, so it needs no network and no API keys. The one exception is the optional
`--real-art` flag, which reads your TMDB key from the local config to load real titles and
artwork; everything else stays stubbed.

Fixtures are shaped to surface the bugs that are hard to eyeball: several hundred cards,
deliberate same-title collisions (Dune 1984/2021, IT 1990/2017) carrying different ratings, and
a share of entries with no IMDb rating.

---

## 🔄 Updating & Watchtower Safety

All configurations, credentials, user accounts, and request history reside exclusively in your `./config/` directory.

When updating the container:
```bash
docker compose pull
docker compose up -d
```
Or when managed automatically via **Watchtower**, your settings are **never overwritten or lost**.

---

## 🛠️ Build from Source

```bash
git clone https://github.com/NickLnn/NickSeer.git
cd NickSeer
docker compose up -d --build
```

---

## 📄 License

Distributed under the **MIT License**. See `LICENSE` for details.
