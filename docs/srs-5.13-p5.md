# SRS 5.13 (part): engineering (P5)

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
