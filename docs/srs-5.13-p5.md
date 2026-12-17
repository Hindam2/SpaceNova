# SRS 5.13 (part): engineering and the SpaceNova assistant (P5)

Text for SRS section 5.13, to be reviewed by the team.

## 5.13.3 Engineering on the server

1. `GET /api/engineering/diagnostics/:objectId` shall give an object's element-set history with
   the position residual of each older set against the newest. Engineers only.
2. `GET /api/engineering/decay` shall list low-orbit objects with an estimated re-entry date, the
   window around it and the inputs used (F10.7, Kp). When no space weather has arrived, average
   activity shall be assumed and the response marked degraded. Every estimate carries the
   disclaimer that it is not for operational re-entry planning.
3. The vehicle analysis shall be checked against published launchers
   (`validation/vehicles/record.md`) and the decay estimate back-tested against real re-entries
   (`validation/decay/record.md`, pending a Space-Track account).

## 5.13.4 The SpaceNova assistant

1. Every signed-in role shall be able to ask questions in an "Ask SpaceNova" drawer. Answers
   stream as they are written, and a "Looking up…" line shows while data is fetched.
2. The assistant shall use Claude (`claude-opus-5-5`) on the server by default. Another provider
   with tool calling (for example Gemini) may be chosen in the server's settings without code
   changes. The API key shall stay on the server and never reach the browser or the repository.
3. The assistant shall answer only through read-only tools, offered by role: everyone (search
   objects, an object, next passes, explain a pass, launches, space weather, own plans, own
   observations); Engineers (element-set history, decay, vehicle designs, station bookings);
   Researchers (describe a dataset with at most 50 rows, draft a citation, propose a saved query
   for review); Admins (data-source health). No tool shall change data.
4. Every figure in an answer shall come from a tool result and be shown with its source and age.
   Computed and estimated values shall keep their labels. Figures without a source shall be
   logged.
5. Questions about operational, navigational or collision use shall get the SRS disclaimer.
6. A refusal by the model shall be shown as a short plain message.
7. The drawer shall show a notice that questions are sent to Anthropic, keep a conversation
   history, and let the person delete any conversation. Deleting an account shall delete its
   conversations and usage records.
8. Cost shall be limited by a token budget per conversation, a daily question limit per person
   and a monthly spend limit in the Anthropic Console. Token use shall be logged per person.
9. A dropped connection shall not lose the answer or leave a tool call unanswered.
10. The assistant shall pass its 40-question evaluation set (`ai/assistant/eval`) above an agreed
    bar before every release.
