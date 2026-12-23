/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import sharp from "sharp";
import { DocumentError } from "./errors";

const WIDTH = 480;
const HEIGHT = 160;
const MOST_PIXELS = 40_000_000;

// By its first bytes, so an SVG, which can point to other files, is never opened
const isPicture = (file: Buffer): boolean =>
  file.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ||
  file.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  file.subarray(0, 4).toString("latin1") === "GIF8" ||
  (file.subarray(0, 4).toString("latin1") === "RIFF" && file.subarray(8, 12).toString("latin1") === "WEBP");

/** A logo as a small PNG inside a text, which is how a document takes it. */
export const smallLogo = async (file: unknown): Promise<string> => {
  if (!Buffer.isBuffer(file) || !isPicture(file)) throw new DocumentError("invalid_logo");
  try {
    const picture = await sharp(file, { limitInputPixels: MOST_PIXELS })
      .autoOrient()
      .resize({ width: WIDTH, height: HEIGHT, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    return `data:image/png;base64,${picture.toString("base64")}`;
  } catch {
    throw new DocumentError("invalid_logo");
  }
};
