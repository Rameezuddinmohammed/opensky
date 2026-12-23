# Antigravity: use your Google AI plan

Opensky can use Google’s own Antigravity CLI (`agy`) as its AI. Requests then
count toward the Google AI plan you signed in to Antigravity with, and no API
key is needed. It’s off until you choose it in **Settings → Your AI → Switch →
Antigravity**.

## What you need

1. Install Google’s Antigravity CLI yourself, from Google, so `agy` is on your
   PATH. Opensky never downloads it. If it lives somewhere else, set
   `OPENSKY_AGY` to its full path.
2. In Opensky, choose **Antigravity**. If agy isn’t signed in yet, it opens its
   own Google sign-in in your browser.

## How it works

Opensky starts your installed `agy acp` exactly as Google ships it and talks to
it over the agent client protocol. agy runs its own reasoning with the Gemini
model your plan gives it. Opensky sends your request and a picture of the
screen, and offers agy two tools through Opensky’s own tool server: **look**
and **act**. Every step goes through the same checks, reviews and Stop as any
other AI’s. agy’s requests to use any other tool (a shell, files, the web) are
turned down.

Opensky never sees, reads, stores or passes your Google sign-in. agy keeps it.

## Google’s rules

Google’s [Antigravity terms](https://antigravity.google/terms), section 6,
allow running the unmodified Antigravity harness through its supported
interfaces, including “wrapping it with a third-party user interface (e.g., via
agent client protocol)”, and configuring it with MCP servers. They forbid using
Antigravity’s sign-in or tokens in other software, changing or bypassing agy,
using it as a raw model for another agent loop, and sharing one plan between
people. Opensky follows that:

- agy is run as you installed it, with its own sign-in.
- agy runs its own loop; Opensky is the window and the tools.
- One person: your plan, on your computer.
- Only while you’re there: background answers are off with Antigravity.

Google says breaking these rules can lead to suspension of your Antigravity
access, with an appeal path, and no impact on the rest of your Google account.
Google also says it can’t promise automated checks won’t flag a third-party
app. If that risk matters to you, an AI Studio API key (**Use an API key**) is
the supported way to use Gemini in other apps.

## Limits

- Not tested against a real agy yet; the tests use a stand-in that speaks the
  same protocol. Please report what you see.
- Voice is turned into text on your computer, then sent to agy as words.
- Two-way live voice isn’t available with Antigravity.
