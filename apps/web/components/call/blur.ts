"use client";
// Background blur for your own camera, in calls and in event meetings. It is
// done in the browser: the pictures go nowhere to be blurred, and the files it
// needs come from DaveUp's own site (see next.config.mjs), not a third party.
//
// The rule that matters: someone who chose blur is never sent out unblurred.
// The blur starts before the camera is published, and if it cannot start the
// camera stays off.
import { useCallback, useState } from "react";
import type { LocalVideoTrack, Room, Track } from "livekit-client";

// Types only: this file is on every page, and LiveKit's client is large.
const CAMERA = "camera" as Track.Source.Camera;
const KEEP = "daveup.blur";
/** The choice made since the page opened, in case the browser won't store it. */
let chosen: boolean | undefined;

/** Kept on this device: it is about the room you are sitting in. */
export function wantsBlur(): boolean {
  if (chosen !== undefined) return chosen;
  try {
    return localStorage.getItem(KEEP) === "1" && canBlur();
  } catch {
    return false;
  }
}
export function keepBlur(on: boolean) {
  chosen = on;
  try {
    if (on) localStorage.setItem(KEEP, "1");
    else localStorage.removeItem(KEEP);
  } catch {
    /* Private browsing: it lasts until the page is closed. */
  }
}

let can: boolean | undefined;
/** Older phones and browsers can't do this; they don't see the switch. */
export function canBlur(): boolean {
  if (typeof document === "undefined") return false;
  if (can === undefined) {
    const canvas = typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
    can = canvas && typeof OffscreenCanvas !== "undefined" && typeof VideoFrame !== "undefined" && typeof createImageBitmap !== "undefined";
    if (can) {
      const gl = document.createElement("canvas").getContext("webgl2");
      can = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
  return can;
}

export class BlurFailed extends Error {}
export const BLUR_FAILED = "Blur could not start, so your camera was left off. Try again, or turn blur off.";

async function addBlur(track: LocalVideoTrack) {
  try {
    const { BackgroundProcessor } = await import("@livekit/track-processors");
    const blur = BackgroundProcessor({
      mode: "background-blur",
      blurRadius: 12,
      assetPaths: { tasksVisionFileSet: process.env.VISION_FILES, modelAssetPath: "/vision/selfie_segmenter.tflite" },
    });
    // The library sends its first picture unblurred, to show something sooner. Not here.
    blur.transformer.isFirstFrame = false;
    await track.setProcessor(blur);
  } catch (e) {
    console.warn("Background blur could not start", e);
    throw new BlurFailed();
  }
}

/** Your camera, blurred from its first picture when asked. Stops the camera if that fails. */
export async function openCamera(blur: boolean): Promise<LocalVideoTrack> {
  const { createLocalVideoTrack } = await import("livekit-client");
  const track = await createLocalVideoTrack({ facingMode: "user" });
  if (!blur) return track;
  try {
    await addBlur(track);
    return track;
  } catch (e) {
    track.stop();
    throw e;
  }
}

const cameraOf = (room: Room) => room.localParticipant.getTrackPublication(CAMERA)?.videoTrack as LocalVideoTrack | undefined;

/** Turn the camera on or off, keeping to the choice about blur. */
export async function setCamera(room: Room, on: boolean) {
  const me = room.localParticipant;
  if (!on) return void (await me.setCameraEnabled(false));
  const blur = wantsBlur();
  const old = cameraOf(room);
  if (old && !!old.getProcessor() === blur) return void (await me.setCameraEnabled(true));
  // The choice changed while the camera was off: start again rather than show the old one.
  if (old) await me.unpublishTrack(old);
  if (!blur) return void (await me.setCameraEnabled(true));
  const track = await openCamera(true);
  try {
    await me.publishTrack(track, { source: CAMERA });
  } catch (e) {
    track.stop();
    throw e;
  }
}

/** The switch during a call. With the camera off, the choice waits for the camera. */
export function useBlur(room: Room) {
  const [on, setOn] = useState(wantsBlur);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const set = useCallback(
    async (next: boolean) => {
      setBusy(true);
      setFailed(false);
      try {
        const track = cameraOf(room);
        if (track && !track.isMuted) {
          if (next) await addBlur(track);
          else await track.stopProcessor();
        }
        keepBlur(next);
        setOn(next);
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [room],
  );
  return { can: canBlur(), on, busy, failed, set };
}
