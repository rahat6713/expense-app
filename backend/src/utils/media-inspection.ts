import { execFile } from "child_process";
import { promisify } from "util";

const execute = promisify(execFile);

function inspectTool(executable: string, args: string[]) {
  return execute(executable, args, {
    timeout: 12_000,
    maxBuffer: 64 * 1024,
    env: { ...process.env, LC_ALL: "C" },
    windowsHide: true,
  });
}

export class MediaInspectionError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export async function createThumbnail(path: string, mime: string) {
  const coder = mime.slice("image/".length);
  const thumbnail = `${path}.thumbnail`;
  let stdout: string;
  try {
    ({ stdout } = await inspectTool(
      process.env.IMAGE_CONVERT_PATH || "convert",
      [
        "-limit",
        "memory",
        "48MiB",
        "-limit",
        "map",
        "64MiB",
        "-limit",
        "disk",
        "48MiB",
        "-limit",
        "width",
        "10000",
        "-limit",
        "height",
        "10000",
        "-limit",
        "thread",
        "1",
        `${coder}:${path}[0]`,
        "-auto-orient",
        "-format",
        "%w %h",
        "-write",
        "info:-",
        "-thumbnail",
        "360x360>",
        "-strip",
        "-quality",
        "82",
        `jpeg:${thumbnail}`,
      ]
    ));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MediaInspectionError(
        503,
        "Image processing is temporarily unavailable"
      );
    }
    throw new MediaInspectionError(
      400,
      "Image cannot be decoded within the supported dimensions"
    );
  }
  const [width, height] = stdout.trim().split(/\s+/).map(Number);
  if (!width || !height)
    throw new MediaInspectionError(400, "Invalid image dimensions");
  return { thumbnail, imageDimensions: { width, height } };
}

export async function checkVideo(path: string, maxSeconds: number) {
  let stdout: string;
  try {
    ({ stdout } = await inspectTool(
      process.env.VIDEO_DISCOVERER_PATH || "gst-discoverer-1.0",
      ["--timeout=8", path]
    ));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MediaInspectionError(
        503,
        "Video inspection is temporarily unavailable"
      );
    }
    throw new MediaInspectionError(400, "The video could not be decoded");
  }
  const duration = /^\s*Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/m.exec(stdout);
  if (!duration || !/^\s*video #\d+:/im.test(stdout)) {
    throw new MediaInspectionError(
      400,
      "The file does not contain a supported video"
    );
  }
  const seconds =
    Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  if (seconds <= 0 || seconds > maxSeconds) {
    throw new MediaInspectionError(
      400,
      `Video duration must be at most ${maxSeconds} seconds`
    );
  }
  return seconds;
}
