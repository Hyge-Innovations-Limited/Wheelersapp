/**
 * The application's photos are sent one at a time (13 Dec 2026). Sent all in
 * one request, the licence, the selfie and up to ten car photos made a 20–50 MB
 * request that a phone with little memory could not build ("Your application
 * was not sent"). Now each photo is read, sent on its own and let go, and
 * Submit carries only the ids the server answered.
 *
 * A photo already sent is not sent again: tapping Submit after a failure picks
 * up where it stopped. Kept per account, part and file.
 */

import { ACTION_NO_ANSWER_MESSAGE, NO_ANSWER_MESSAGE } from "./request-time-limit";

export type KycPhotoPart = "licence" | "selfie" | "vehicle";

export interface KycPhotoUris {
  licence?: string;
  selfie?: string;
  vehicle?: string[];
}

export interface KycPhotoIds {
  licencePhoto?: string;
  selfiePhoto?: string;
  vehiclePhotos?: string[];
}

/** The photos themselves, for a server from before /drivers/kyc/photo (all in one request). */
export interface KycPhotoImages {
  licenceImage?: string;
  selfieImage?: string;
  vehicleImages?: string[];
}

export interface KycPhotoSender {
  /** The file as base64. */
  read: (uri: string) => Promise<string>;
  /** Is the file still on the phone? A read that fails on a file that is gone says which photo (PhotoGoneError). */
  exists?: (uri: string) => boolean;
  /** Sends one photo; the id the server answered. */
  upload: (part: KycPhotoPart, base64: string) => Promise<string>;
}

/** Ids of photos this phone has sent, by account, part and file. */
export type SentPhotos = Map<string, string>;

const sentKey = (account: string, part: KycPhotoPart, uri: string) => `${account}\n${part}\n${uri}`;

/**
 * A photo whose file is no longer on the phone (Timi, 29 Dec 2026: a driver tapped Submit for hours and saw only
 * "Your application was not sent"; cheap phones clear the app's photo cache). Every tap failed the same way, before
 * anything was sent. Now the app says which photo to take again.
 */
export class PhotoGoneError extends Error {
  constructor(readonly part: KycPhotoPart, readonly uri: string) {
    super(`The ${part} photo is no longer on this phone.`);
    this.name = "PhotoGoneError";
  }
}

/** The file read; a failed read of a file that is gone is a PhotoGoneError, anything else as it was. */
async function readPhoto(sender: Pick<KycPhotoSender, "read" | "exists">, part: KycPhotoPart, uri: string): Promise<string> {
  try {
    return await sender.read(uri);
  } catch (error) {
    let gone = false;
    try {
      gone = sender.exists ? !sender.exists(uri) : false;
    } catch {
      gone = false;
    }
    if (gone) throw new PhotoGoneError(part, uri);
    throw error;
  }
}

/**
 * Sends each photo that is given, one after the other, never two in memory at
 * once. Fails on the first photo that cannot be read or sent; the ones before
 * it are remembered in `sent`.
 */
export async function sendKycPhotos(
  photos: KycPhotoUris,
  account: string,
  sender: KycPhotoSender,
  sent: SentPhotos,
): Promise<KycPhotoIds> {
  const one = async (part: KycPhotoPart, uri: string): Promise<string> => {
    const key = sentKey(account, part, uri);
    const known = sent.get(key);
    if (known) return known;
    const id = await sender.upload(part, await readPhoto(sender, part, uri));
    sent.set(key, id);
    return id;
  };

  const ids: KycPhotoIds = {};
  if (photos.licence) ids.licencePhoto = await one("licence", photos.licence);
  if (photos.selfie) ids.selfiePhoto = await one("selfie", photos.selfie);
  if (photos.vehicle) {
    const vehiclePhotos: string[] = [];
    for (const uri of photos.vehicle) vehiclePhotos.push(await one("vehicle", uri));
    ids.vehiclePhotos = vehiclePhotos;
  }
  return ids;
}

/** Every photo read at once, as before: only for a server that has no /drivers/kyc/photo. */
async function everyPhotoAsBase64(photos: KycPhotoUris, sender: Pick<KycPhotoSender, "read" | "exists">): Promise<KycPhotoImages> {
  const [licenceImage, selfieImage, vehicleImages] = await Promise.all([
    photos.licence ? readPhoto(sender, "licence", photos.licence) : undefined,
    photos.selfie ? readPhoto(sender, "selfie", photos.selfie) : undefined,
    photos.vehicle ? Promise.all(photos.vehicle.map((uri) => readPhoto(sender, "vehicle", uri))) : undefined,
  ]);
  return { licenceImage, selfieImage, vehicleImages };
}

export interface KycApplicationSender extends KycPhotoSender {
  /** Sends the application (Submit, or Send for review) with these photo fields. */
  send: (photos: KycPhotoIds | KycPhotoImages) => Promise<void>;
  /** The HTTP status and code of a server's answer; null for anything else (offline, no answer, a file not read). */
  answerOf: (error: unknown) => { status: number; code?: string; message: string } | null;
}

/**
 * The whole sending: each photo on its own, then the application with their
 * ids. A server from before the photo route (its own "Not found") gets every
 * photo in one request, as before. A photo that got no answer says the network
 * is slow (it was not sent, so "it may have gone through" would be wrong).
 */
export async function sendKycApplication(
  photos: KycPhotoUris,
  account: string,
  sender: KycApplicationSender,
  sent: SentPhotos,
): Promise<void> {
  let fields: KycPhotoIds | KycPhotoImages;
  try {
    fields = await sendKycPhotos(photos, account, sender, sent);
  } catch (error) {
    const answer = sender.answerOf(error);
    if (answer && answer.status === 404 && answer.message === "Not found") {
      fields = await everyPhotoAsBase64(photos, sender);
    } else if (!answer && error instanceof Error && error.message === ACTION_NO_ANSWER_MESSAGE) {
      throw new Error(NO_ANSWER_MESSAGE);
    } else {
      throw error;
    }
  }

  try {
    await sender.send(fields);
  } catch (error) {
    // The server no longer takes a photo sent earlier: the next tap sends every photo again.
    if (sender.answerOf(error)?.code === "BAD_PHOTO") sent.clear();
    throw error;
  }
  sent.clear();
}
