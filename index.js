// Background task definitions must load before anything else touches them.
import './lib/background-location';
// Always online (Phase 2 build): the silent-push and iPhone region-exit wakes.
import './lib/background-wake';
require("react-native-get-random-values");

require("expo-router/entry");
