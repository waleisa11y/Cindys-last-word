# Cindy's Last Word

A word game that goes with a 4 by 4 sliding letter puzzle. Players enter the words they make on the puzzle, and the game checks each one against a hidden word list and keeps track of what they have found.

## Playing

Play at [cindyslastword.com](https://cindyslastword.com). The game is private: it needs an account, and sign-up is closed.

## What's in the game

- The sliding puzzle: four-letter words made on the puzzle.
- Top shelf words: a second, hand-picked collection.
- Hints for words that haven't been found yet.
- A list of found words, stats and milestones.

## Accessibility

The game is built for screen reader users and to WCAG 2.2 Level AA. It has been tested with VoiceOver on iPhone, and with JAWS and NVDA on Windows.

Colors meet the WCAG contrast minimums in light and dark mode: at least 4.5 to 1 for text, and at least 3 to 1 for large text and for buttons, form field borders and focus outlines.

## How it works

The site is plain HTML, CSS and JavaScript, hosted on GitHub Pages. Words are checked in a Supabase database, so the word list is never sent to the browser.
