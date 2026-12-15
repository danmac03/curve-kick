// PROTOTYPE - NOT FOR PRODUCTION
// Question: does swiping a curving shot feel fun and easy for a child of 6 to 9?
// Date: 2026-12-14
// Every tuning value lives here, each with value, min, max and step. The game reads them live
// through tune.<name> (index.html); the tweak panel, an add-on, writes them back here.
window.CONFIG = {
  seed: 1, // every gameplay random call reads rng(), seeded from this (or ?seed= in the address)
  volume: { value: 0.5, min: 0, max: 1, step: 0.05 },
  musicVolume: { value: 0.35, min: 0, max: 1, step: 0.05 },   // the elves' intro tune, under the sound effects
  musicTempo: { value: 150, min: 100, max: 200, step: 5 },     // beats per minute of the intro tune

  // --- The match ---
  shotsEach: { value: 5, min: 1, max: 10, step: 1 },        // shots per player before sudden death
  tutorialShots: { value: 1, min: 0, max: 5, step: 1 },     // the first N shots after opening the game show the finger demo

  // --- The swipe (logical pixels, the screen is 1280 x 720) ---
  minSwipe: { value: 40, min: 10, max: 120, step: 5 },      // shorter than this is a tap, not a shot
  aimGain: { value: 0.85, min: 0.4, max: 1.5, step: 0.05 }, // how far sideways a slanted swipe sends the ball (1 = straight along the finger)
  powerMin: { value: 70, min: 0, max: 200, step: 10 },      // swipe length that keeps the ball on the grass
  powerLen: { value: 330, min: 150, max: 600, step: 10 },   // extra length that lifts the ball to the crossbar; more goes over
  curveGain: { value: 2.4, min: 0.5, max: 5, step: 0.1 },   // how much a bent swipe counts as curve
  curveShift: { value: 0.35, min: 0, max: 1, step: 0.05 },  // how far full curve bends the landing spot (goal half-widths)
  bulgePx: { value: 120, min: 0, max: 250, step: 10 },      // how wide the ball's path bows on screen at full curve

  // --- The keeper ---
  keeperReach: { value: 0.42, min: 0.2, max: 0.8, step: 0.02 }, // save radius around the dive spot (goal half-widths)
  curveBeat: { value: 0.35, min: 0, max: 0.8, step: 0.05 },     // full curve shrinks the keeper's reach by this share
  diveStart: { value: 0.12, min: 0, max: 0.5, step: 0.02 },     // seconds after the kick before the keeper moves
  diveTime: { value: 0.4, min: 0.1, max: 1, step: 0.05 },       // seconds the dive takes

  // --- Timing ---
  flightTime: { value: 0.85, min: 0.3, max: 2, step: 0.05 },    // seconds from boot to goal line
  resultTime: { value: 2.6, min: 1, max: 6, step: 0.2 },        // seconds GOAL / SAVED / MISS stays up before the next shot

  // --- The computer opponent (1 player) ---
  cpuSpread: { value: 0.9, min: 0.3, max: 1.3, step: 0.05 },    // how wide the computer aims (goal half-widths); over ~0.97 can miss
  cpuCurve: { value: 0.6, min: 0, max: 1, step: 0.05 },         // most curve the computer puts on a shot
  cpuDelay: { value: 0.9, min: 0.2, max: 3, step: 0.1 },        // seconds the computer waits before it shoots

  // --- Two phones ---
  netPoll: { value: 0.25, min: 0.1, max: 1, step: 0.05 },       // seconds between checks for the other phone's move

  // --- Keyboard play (for a computer) ---
  keyAimSpeed: { value: 1.2, min: 0.3, max: 3, step: 0.1 },     // goal half-widths per second
  keyCurveSpeed: { value: 1.5, min: 0.3, max: 4, step: 0.1 },   // curve per second
};
