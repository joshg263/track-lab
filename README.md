# Track Lab

An AI-collaborative race-track designer. Pick a real landscape, lay out a circuit from scratch, and check it as you go: gradients, corners, sightlines, a racing line, and a rough lap estimate.

![A hand-edited circuit on the Nishiwaki Basin site, with the racing line and layout checks visible](docs/screenshot.png)

## Why

I've been an F1 fan since I was about six. The tracks I love most are the classic ones that sit in the land, like Spielberg, where the valley itself forms an arena and one grandstand can see several sections of the lap. This project is me learning to design one.

## Design and drive

The app is a browser game-style editor on real elevation data for the Nishiwaki Basin (Hyogo, Japan).

- **Shape the lap.** Drag a corner, drag a + to add one, and set each corner's radius, height and banking. The road is fitted to the ground within your slope and digging limits, and the hillside is cut or filled to match.
- **Drive it.** Cockpit, chase and overhead cameras, with two drag sticks: the left steers, the right accelerates (up) and brakes (down). They work on a touchscreen or a gamepad. On desktop, one mouse drag does both, or use the keyboard. "Drive from here" drops you in just before the corner you are working on. An autopilot will lap for you. The Menu button pauses, with Resume, Back on track, Edit track and Home.
- **Feel.** The tyres tell you what they are doing, using the same slip figures as the physics. Scrub builds up to the limit and stutters once you slide, kerbs buzz at stripe speed, and the sticks turn amber then red. Controllers and Android phones also rumble where the browser allows it. iPhone browsers don't, so there is an iPhone app that does (below).
- **Run-off that sizes itself.** On every edit, simulated cars leave the road all round the lap: some lose grip at racing speed, some arrive carrying extra speed after a brake problem. Each slows on the run-off surface until it stops or reaches the barrier. Barriers move out until the hit is survivable, or as far as there is room. You can choose gravel or asphalt per corner.
- **Racing line and kerbs.** The line is worked out from lap time and uses the full road. Raised kerbs go where it clips an apex, and dropped kerbs where it runs wide at the exit.
- **Pits and paddock.** A drivable pit lane, garages, race control and paddock beside the start straight, on either side. The pit limiter holds 80 km/h.
- **Grandstands.** One long main stand opposite the pits, then stands at the corners that add the most: corners in view, close action, and parts of the lap no other stand sees. Tap one to see what it sees, or watch a lap from its seats.
- **Kart track.** Choose "Kart track" as the venue to design and drive a small track in a rental-style kart. The facts, lap estimate, run-off and camera all switch to kart figures, and a panel checks the layout against published kart rules as you edit. Kart and car designs are saved separately.
- **Compare.** Every edit shows the change in estimated lap time and earth moved. "Copy link" puts the whole layout in a URL.

One set of car figures drives both the lap estimate and the car: downforce, drag, engine power, shared tyre grip for turning and braking, and lighter or heavier grip over crests and dips. It is meant to be believable, not a validated model of a real car.

### Run-off: what is regulation and what is ours

From the FIA's [Appendix O (2026)](https://www.fia.com/system/files/documents/appendix_o_2026_published_23122025.pdf), read through search extracts rather than the full document: run-off goes mainly on the outside of corners, typically 30 to 100 m deep depending on approach and cornering speed; it falls away by 3% at most; shallow impacts call for a smooth continuous barrier and steep ones for an energy-absorbing barrier.

Appendix O leaves the sizing itself to simulation, so these are our own assumptions, all in `src/core/runoff.ts`: tyre grip while sliding, deceleration in gravel (1.15 g after a 5 m skim) and on grass, 20% lost braking for the brake-problem case, and a target of 54 km/h into an energy-absorbing barrier. This is a design aid, not a homologation check.

### Kerbs and pits: what is regulation and what is ours

Kerbs: the FIA's [circuit drawing format](https://www.fia.com/file/2900/download?token=7ZCYPbld) puts them outside the track edge, and pairs a rising type (5 cm at the back) with apexes and a dropped type (5 cm below the track) with corner exits. We found no published rule for where along a corner they start and stop, so length and position follow the racing line.

Pits: Appendix O advises a pit lane at least 12 m wide beside the starting straight, with a pit wall and signalling platform between them. Ramp lengths, garage and paddock sizes, 11 teams and the 80 km/h limit are ours. As with run-off, both documents were read through search extracts.

### Kart track: what is regulation and what is ours

Pick the rules to check against: FIA Karting Grade 1, 2 or 3 (3 to start with), or the Japanese JAF categories. Each check in the panel shows its limit and is marked as a regulation, with a link, or as our assumption. The limits are in `src/core/rules.ts`. This is a design aid, not a homologation check, and it does not cover everything those rules ask for.

Ours, not regulation: the kart itself (240 kg with driver, 6.1 kW, 75 km/h flat out, rear brakes only, in `src/core/vehicle.ts`), and the run-off figures in `src/core/runoff.ts`: a target of 25 km/h into a barrier, half the braking lost in the brake-problem case, and grip and gravel figures. The lap estimate has not been compared with a real kart. The tyre walls, plastic barriers, bleachers and club paddock beside the start straight are scenery in typical kart-track sizes; there is no kart pit lane to drive.

### iPhone app

The same game in a native shell (`ios/`), with vibration through Apple's Core Haptics. You need a Mac with Xcode, and an iPhone on iOS 16.4 or later.

1. On the Mac, run `npm install`, then `npm run ios`. That builds the game into the app and opens Xcode.
2. In Xcode, click TrackLab, then Signing & Capabilities, and choose your team. A free Apple ID works for your own phone. If the bundle identifier is taken, change it to something of your own.
3. Plug in the iPhone, pick it at the top of the window and press Run. The first time, the phone asks you to turn on Developer Mode and to trust the developer in Settings.

With a free Apple ID the app stops opening after 7 days until you press Run again. Run `npm run ios` again after changing the game.

Not built yet: bridges, ghost laps, other sites, other venue types, a kart pit lane, and overtaking or flow scoring.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # lap, physics and link checks
npm run build
```

Code: `src/core` (terrain, track, lap time, car; no graphics, tested in Node), `src/world` (rendering) and `src/main.ts` (app). The road-height fit comes from the work in pull request 12.

## The original viewer

`viewer/` and `scripts/` hold the first version, with its layout checks, grandstand views and the Red Bull Ring calibration site. It is unchanged.

## How it was built

The work was done in small, one-job spikes with Cursor cloud agents. Each spike was reviewed (including Codex review threads, which were answered in the pull request) and previewed before merge.

## Running the original viewer

Python 3.10+, then:

```bash
make setup
```

To design on Nishiwaki Basin (site data is already in the repo):

```bash
python3 scripts/serve.py 8000
```

Open [http://localhost:8000/site.html?site=nishiwaki_basin&layout=version-1](http://localhost:8000/site.html?site=nishiwaki_basin&layout=version-1).

To view the Red Bull Ring (this downloads a Copernicus DEM tile on the first run, then writes `viewer/data/`):

```bash
make all
make serve
```

Open [http://localhost:8000](http://localhost:8000).

Offline checks:

```bash
make verify
make direction-loop-verify
```

`make verify` uses a committed DEM crop and does not need a network. The JavaScript parity check needs Node 18+; set `SKIP_JS_PARITY=1` to skip it.

## Credits and data

The code is released under the MIT License.

Committed elevation crops were produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30. Source: [Copernicus DEM GLO-30](https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model) via [AWS Open Data](https://registry.opendata.aws/copernicus-dem/). Subsequent users of these elevation crops are bound by the same obligations.

Terrain imagery is [Sentinel-2 cloudless](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016 & 2017), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Buildings, grandstands, and woodland at the Red Bull Ring, and the original circuit geometry, are © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/). The Red Bull Ring centreline used here is from [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) (MIT).

No accounts, API keys, or paid services are required to run the project.
