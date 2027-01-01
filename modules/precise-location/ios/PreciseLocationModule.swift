import CoreLocation
import ExpoModulesCore

/**
 * Precise location on iPhone, with the phone's own popup. A driver who turned
 * "Precise Location" off has only an area, so pickups land in the wrong place.
 * iOS lets an app ask for precise with a system popup ("Allow once"); it lasts
 * until the app is closed, so the app asks again on Go Online.
 *
 *   isPrecise()              → true when the phone gives exact location
 *   requestPrecise(key)      → shows the popup when needed; true when precise after it
 *
 * key names the reason in Info.plist NSLocationTemporaryUsageDescriptionDictionary.
 * No location permission at all: it returns false and shows nothing.
 */
public class PreciseLocationModule: Module {
  private var manager: CLLocationManager?

  private func locationManager() -> CLLocationManager {
    if let manager = manager { return manager }
    let created = CLLocationManager()
    manager = created
    return created
  }

  public func definition() -> ModuleDefinition {
    Name("WheelersPreciseLocation")

    AsyncFunction("isPrecise") { () -> Bool in
      return self.locationManager().accuracyAuthorization == .fullAccuracy
    }.runOnQueue(.main)

    AsyncFunction("requestPrecise") { (purposeKey: String, promise: Promise) in
      let manager = self.locationManager()
      if manager.accuracyAuthorization == .fullAccuracy {
        promise.resolve(true)
        return
      }
      let status = manager.authorizationStatus
      guard status == .authorizedAlways || status == .authorizedWhenInUse else {
        promise.resolve(false)
        return
      }
      manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: purposeKey) { _ in
        DispatchQueue.main.async {
          promise.resolve(manager.accuracyAuthorization == .fullAccuracy)
        }
      }
    }.runOnQueue(.main)
  }
}
