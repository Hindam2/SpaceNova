# Validation record: launch vehicle staging against published performance (P5, plan task 2)

Each launcher is assembled from the component library (src/mock/vehicles.js, whose parts carry their sources) and analysed by src/engine/vehicle.js. The budgets include losses: low Earth orbit 9.4 km/s (200 km circular, due east), geostationary transfer 11.8 km/s.

| Launcher | Target | Velocity change with the published payload | Lift-off T/W | Largest payload reaching the target budget | Published payload | Difference |
| --- | --- | --- | --- | --- | --- | --- |
| Falcon 9 Full Thrust, expendable | Low Earth orbit | 8.89 km/s | 1.36 | 17,726 kg | 22,000 kg | -19% |
| Falcon 9 Full Thrust, expendable | Geostationary transfer orbit | 10.98 km/s | 1.39 | 5,060 kg | 8,300 kg | -39% |
| Electron, two stages | Low Earth orbit | 8.47 km/s | 1.65 | 126 kg | 300 kg | -58% |

Sources of the published figures:

- Falcon 9 Full Thrust, expendable, Low Earth orbit: SpaceX, "Capabilities & Services": LEO 22,000 kg, maximum capability on a fully expendable vehicle
- Falcon 9 Full Thrust, expendable, Geostationary transfer orbit: SpaceX, "Capabilities & Services": GTO 8,300 kg, maximum capability on a fully expendable vehicle
- Electron, two stages, Low Earth orbit: Rocket Lab, Electron: "Payload to LEO 300 kg" (https://rocketlabcorp.com/launch/electron.html)

How to read it: the analysis is the ideal rocket equation per stage with one fixed loss budget, so a
difference of a few tens of per cent is the expected size of error, not a fault. Two simplifications
push the computed payload in known directions: the fairing is carried all the way to orbit (real
fairings are dropped early in the second-stage burn, which favours the real vehicle), and the real
LEO figures assume a lower, due-east orbit or a different loss budget than the 9.4 km/s used here.

Finding: the small launcher comes out much further short than the medium one. Likely reasons, not yet
checked one by one: one fixed 9.4 km/s budget for every vehicle (real losses depend on the vehicle and
trajectory); Electron drops spent battery packs during the second-stage burn, which the library cannot
express; and its published figure may assume the kick stage. The estimate is therefore conservative,
and more so for small vehicles. A per-vehicle loss budget would be the first thing to try.
