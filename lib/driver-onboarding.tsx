import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from "react";
import { File } from "expo-file-system";
import { ApiError, resubmitDriverKyc, submitDriverKyc, uploadDriverKycPhoto } from "@/lib/api";
import { PhotoGoneError, sendKycApplication, type SentPhotos } from "@/lib/kyc-photos";
import { carPhotoPlacesToSend, carPhotosReady, carPhotosToSend, withCarPhoto } from "@/lib/car-photos";
import { getAccessTokenWithRetry, getStoredLocalAccessToken, type AccessTokenGetter } from "@/lib/access-token";
import { DRAFT_KEY, draftFrom, draftHasProgress, restoreDraft } from "@/lib/driver-onboarding-draft";
import { KYC_STEP_LABELS, stepsToWalk, type KycStep } from "@/lib/kyc-steps";
import type { SelfieCheck } from "@/lib/face-check";

export interface VehicleInfo {
  make: string;
  model: string;
  plate: string;
  year: number;
  phone: string;
}

/** As on the licence: the name, the number and the expiry (YYYY-MM-DD). Drafts from when only the name was asked have no number or expiry. */
export interface LegalDetails {
  legalName: string;
  licenceNumber?: string;
  licenceExpiresOn?: string;
}

export interface OnboardingData {
  legalDetails: LegalDetails | null;
  /** The driver has typed back the code sent to their number. */
  phoneVerified: boolean;
  licenceUri: string | null;
  licenceType: 'image' | 'pdf';
  selfieUri: string | null;
  /** Whether the selfie was taken with the face check: passed, gone on without it, or not on this phone. */
  selfieCheck: SelfieCheck | null;
  vehiclePhotos: string[];
  vehicleInfo: VehicleInfo | null;
  /** Fix mode: only these steps, sent back by the reviewer. Null: the whole application. */
  fixSteps: KycStep[] | null;
  /** What the car was last sent as, to start the vehicle form from in fix mode. */
  vehicleDraft: Partial<VehicleInfo> | null;
}

interface DriverOnboardingContextValue {
  data: OnboardingData;
  setLicenceUri: (uri: string, type?: 'image' | 'pdf') => void;
  setSelfieUri: (uri: string, check?: SelfieCheck) => void;
  setVehiclePhotos: (uris: string[]) => void;
  /** Front (0), back (1) or side (2): a photo, or null to clear it. */
  setCarPhoto: (index: number, uri: string | null) => void;
  setVehicleInfo: (info: VehicleInfo) => void;
  setLegalDetails: (details: LegalDetails) => void;
  setPhoneVerified: (verified: boolean) => void;
  /** Walk only these steps; the last one sends just them. */
  startFix: (steps: KycStep[], vehicleDraft?: Partial<VehicleInfo> | null) => void;
  /** Walk every step (a new application). */
  startFull: () => void;
  /**
   * Sends what this walk collected: the whole application, or only the fixes.
   * `latest` is what the current screen has just set (state updates land
   * after this call, so the last screen hands its own value in).
   */
  submit: (getAccessToken: AccessTokenGetter, latest?: Partial<OnboardingData>) => Promise<void>;
  submitting: boolean;
  /** What they had filled in before the app was closed has been put back (or there was nothing). */
  restored: boolean;
}

const DriverOnboardingContext = createContext<DriverOnboardingContextValue | null>(null);

export function useDriverOnboarding() {
  const ctx = useContext(DriverOnboardingContext);
  if (!ctx) throw new Error("useDriverOnboarding must be inside DriverOnboardingProvider");
  return ctx;
}

/** Whose login this is, read from the token: a draft belongs to the person who started it. */
function accountOf(token: string | null): string | null {
  try {
    const segment = (token ?? "").split(".")[1] ?? "";
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
    const sub = (JSON.parse(atob(base64)) as { sub?: unknown }).sub;
    return typeof sub === "string" && sub ? sub : null;
  } catch {
    return null;
  }
}

async function uriToBase64(uri: string): Promise<string> {
  const file = new File(uri);
  return file.base64();
}

/** Is a photo's file still on the phone? Cheap phones clear the app's photo cache. */
function fileExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

/**
 * The form without a photo whose file is gone, so its step opens empty and asks for it again (Timi, 29 Dec 2026).
 * Only that photo: the rest of what the driver did stays.
 */
export function withoutGonePhoto(data: OnboardingData, gone: { part: "licence" | "selfie" | "vehicle"; uri: string }): OnboardingData {
  if (gone.part === "licence") return data.licenceUri === gone.uri ? { ...data, licenceUri: null } : data;
  if (gone.part === "selfie") return data.selfieUri === gone.uri ? { ...data, selfieUri: null, selfieCheck: null } : data;
  return data.vehiclePhotos.includes(gone.uri)
    ? { ...data, vehiclePhotos: data.vehiclePhotos.map((uri) => (uri === gone.uri ? "" : uri)) }
    : data;
}

/** The first step of these still missing what it needs, if any. */
function firstMissing(data: OnboardingData, steps: readonly KycStep[]): KycStep | null {
  for (const step of steps) {
    if (step === 'licence' && !data.licenceUri) return step;
    if (step === 'details' && !(data.legalDetails?.licenceNumber && data.legalDetails.licenceExpiresOn)) return step;
    if (step === 'phone' && !data.phoneVerified) return step;
    if (step === 'selfie' && !data.selfieUri) return step;
    if (step === 'vehicle' && !data.vehicleInfo) return step;
    if (step === 'vehiclePhotos' && !carPhotosReady(data.vehiclePhotos)) return step;
  }
  return null;
}

export function DriverOnboardingProvider({ children }: { children: ReactNode }) {
  const [current, setData] = useState<OnboardingData>({
    legalDetails: null,
    phoneVerified: false,
    licenceUri: null,
    licenceType: 'image',
    selfieUri: null,
    selfieCheck: null,
    vehiclePhotos: [],
    vehicleInfo: null,
    fixSteps: null,
    vehicleDraft: null,
  });
  const [submitting, setSubmitting] = useState(false);
  /** Photos already sent this session: a Submit tapped again after a failure does not send them twice. */
  const sentPhotos = useRef<SentPhotos>(new Map());

  // Kept on the phone while they are still filling it in, so closing the app
  // (or leaving it to read the text with their code) loses nothing.
  const [restored, setRestored] = useState(false);
  const owner = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        owner.current = accountOf(await getStoredLocalAccessToken());
        if (!owner.current) return;
        const saved = restoreDraft(await AsyncStorage.getItem(DRAFT_KEY), owner.current, Date.now(), fileExists);
        // The licence is a camera photo now (Timi, 31 Dec 2026): a PDF kept from before is asked for again.
        const kept = saved?.licenceType === 'pdf' ? { ...saved, licenceUri: null, licenceType: 'image' as const } : saved;
        // Only into an untouched form: what they have just done here wins.
        if (live && kept) setData((prev) => (draftHasProgress(prev) ? prev : { ...prev, ...kept }));
      } catch {
        // Nothing kept, or it could not be read: they start as before.
      } finally {
        if (live) setRestored(true);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!restored || !owner.current) return;
    if (!draftHasProgress(current)) return;
    void AsyncStorage.setItem(DRAFT_KEY, draftFrom(current, owner.current, Date.now())).catch(() => undefined);
  }, [current, restored]);

  const setLicenceUri = useCallback((uri: string, type: 'image' | 'pdf' = 'image') => {
    setData((prev) => ({ ...prev, licenceUri: uri, licenceType: type }));
  }, []);

  const setSelfieUri = useCallback((uri: string, check?: SelfieCheck) => {
    setData((prev) => ({ ...prev, selfieUri: uri, selfieCheck: check ?? null }));
  }, []);

  const setVehiclePhotos = useCallback((uris: string[]) => {
    setData((prev) => ({ ...prev, vehiclePhotos: uris }));
  }, []);

  const setCarPhoto = useCallback((index: number, uri: string | null) => {
    setData((prev) => ({ ...prev, vehiclePhotos: withCarPhoto(prev.vehiclePhotos, index, uri) }));
  }, []);

  const setVehicleInfo = useCallback((info: VehicleInfo) => {
    setData((prev) => ({ ...prev, vehicleInfo: info }));
  }, []);

  const setLegalDetails = useCallback((details: LegalDetails) => {
    setData((prev) => ({ ...prev, legalDetails: details }));
  }, []);

  const setPhoneVerified = useCallback((verified: boolean) => {
    setData((prev) => ({ ...prev, phoneVerified: verified }));
  }, []);

  const startFix = useCallback((steps: KycStep[], vehicleDraft: Partial<VehicleInfo> | null = null) => {
    setData((prev) => ({ ...prev, fixSteps: steps, vehicleDraft }));
  }, []);

  const startFull = useCallback(() => {
    setData((prev) => ({ ...prev, fixSteps: null, vehicleDraft: null }));
  }, []);

  const submit = useCallback(async (
    getAccessToken: AccessTokenGetter,
    latest?: Partial<OnboardingData>,
  ) => {
    const data = { ...current, ...latest };
    const steps = stepsToWalk(data.fixSteps);
    const missing = firstMissing(data, steps);
    if (missing) {
      throw new Error(`${KYC_STEP_LABELS[missing]} is still missing. Go back and add it.`);
    }

    setSubmitting(true);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Not authenticated.");

      const has = (step: KycStep) => steps.includes(step);
      const photos = {
        licence: has('licence') ? data.licenceUri! : undefined,
        selfie: has('selfie') ? data.selfieUri! : undefined,
        vehicle: has('vehiclePhotos') ? carPhotosToSend(data.vehiclePhotos) : undefined,
      };
      const vehicle = has('vehicle') && data.vehicleInfo
        ? {
          vehicleMake: data.vehicleInfo.make,
          vehicleModel: data.vehicleInfo.model,
          vehiclePlate: data.vehicleInfo.plate,
          vehicleYear: data.vehicleInfo.year,
          phone: data.vehicleInfo.phone || undefined,
        }
        : {};

      const selfieCheck = photos.selfie && data.selfieCheck ? { selfieCheck: data.selfieCheck } : {};
      // Which photo is which (front, back, side, boot), in the order they are sent.
      const places = photos.vehicle ? { vehiclePhotoPlaces: carPhotoPlacesToSend(data.vehiclePhotos) } : {};

      // One photo per request, then the application with their ids (lib/kyc-photos.ts), so a phone with
      // little memory never builds one huge request; a server from before that gets them all in one, as before.
      await sendKycApplication(photos, accountOf(accessToken) ?? "", {
        read: uriToBase64,
        exists: fileExists,
        upload: async (part, image) => (await uploadDriverKycPhoto({ accessToken, part, image })).photo,
        answerOf: (error) => (error instanceof ApiError ? { status: error.status, code: error.code, message: error.message } : null),
        send: async (photoFields) => {
          if (data.fixSteps) {
            await resubmitDriverKyc({ accessToken, ...photoFields, ...places, ...selfieCheck, ...vehicle });
            return;
          }
          await submitDriverKyc({
            accessToken,
            photos: photoFields,
            ...places,
            ...selfieCheck,
            vehicleMake: data.vehicleInfo!.make,
            vehicleModel: data.vehicleInfo!.model,
            vehiclePlate: data.vehicleInfo!.plate,
            vehicleYear: data.vehicleInfo!.year,
            phone: data.vehicleInfo!.phone || undefined,
            legalName: data.legalDetails!.legalName,
            licenceNumber: data.legalDetails!.licenceNumber!,
            licenceExpiresOn: data.legalDetails!.licenceExpiresOn!,
          });
        },
      }, sentPhotos.current).catch((error: unknown) => {
        // A photo no longer on the phone: forget it, so its step asks for it again (the caller says which).
        if (error instanceof PhotoGoneError) setData((prev) => withoutGonePhoto(prev, error));
        throw error;
      });
      // Sent: there is nothing left to pick up later.
      await AsyncStorage.removeItem(DRAFT_KEY).catch(() => undefined);
    } finally {
      setSubmitting(false);
    }
  }, [current]);

  const data = current;

  return (
    <DriverOnboardingContext.Provider value={{ data, setLicenceUri, setSelfieUri, setVehiclePhotos, setCarPhoto, setVehicleInfo, setLegalDetails, setPhoneVerified, startFix, startFull, submit, submitting, restored }}>
      {children}
    </DriverOnboardingContext.Provider>
  );
}
