# Scholar study club and tournaments

## Installation

Use PostgreSQL and the existing authentication settings. Run `pnpm exec prisma generate` and `pnpm exec prisma migrate deploy` before starting this API. Use the matching web branch. Set the web server's SCHOLAR_API_URL to the API base ending in /api/v1.

Registration creates students. A database administrator must promote trusted, verified staff accounts to FACILITATOR or ADMIN in the User table. Have two staff accounts for staff-authored submissions. Authors cannot approve their own work. In Dashboard → Study club → Manage subjects and topics, add subjects and then their topics.

## Authoring

Choose a topic, write a note or set introduction, and expand Build a question set. Choose a difficulty, then add questions or import a UTF-8 CSV using the sample on the page. The header is `question,A,B,C,D,answer,explanation`. Use one letter A–D as the answer. Quote fields containing commas or newlines. Use 1–20 questions, four distinct choices each, and an explanation. Leave the questions empty for a discussion post.

For optional AI drafts set OPENAI_API_KEY on the API server only. SCHOLAR_AI_MODEL defaults to gpt-4.1-mini and must support Chat Completions structured outputs. Only staff can generate, up to ten questions per request, with a 30-second per-account cooldown per process. Set provider spending limits before enabling this. Only subject, topic, count and difficulty are sent as task data. Review accuracy, suitability and originality. No AI response is automatically published.

Another staff member opens Review and checks academic relevance, answer keys, explanations and privacy before approval. Reviewers should reject contact information, abuse and non-academic material. Approved sets join the practice bank and can be selected directly from the feed for duels and hosted events. Sharing invokes the device's share dialog or copies approved post text, without account details or answer keys.

## Competition rules

The invitation or host selects the difficulty, or uses the chosen set's level. Both sides have the same ordered questions and server deadline. After both duel players are ready or the host starts an event, a five-second countdown precedes play. Late arrivals use the remaining time. Standings use correct answers and shared ranks. Class and school tournaments use self-reported profile labels captured at registration. Check team membership before closing registration. These are single-round cups, not knockout brackets. For high-stakes use, verify rosters separately and keep the bank private from contestants, since creators know their own questions and practice can include them.

Leagues start at 0, 250, 750 and 1,500 lifetime XP. Five correct answers in a UTC day earn the Daily ace badge. Recommendations use the last twenty completed quizzes. Badges are derived from results and do not add extra XP.
