
const http = require("node:http");

const PORT = process.env.PORT || 3000;

const MANIFEST = {
  id: "com.hamzah.bitchord.lossless",
  name: "Hamzah Legal Lossless",
  version: "1.0.0",
  resources: ["search", "stream"],
  checkValidLossless: 1,
  allowDownloads: 1
};

const LICENSES = [
  "creativecommons.org/licenses/by/",
  "creativecommons.org/licenses/by-sa/",
  "creativecommons.org/publicdomain/zero/",
  "creativecommons.org/publicdomain/mark/"
];

function allowedLicense(value) {
  if (!value) return false;

  const license = String(value).toLowerCase();

  return LICENSES.some(x => license.includes(x));
}

async function getJSON(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "BitChord-Lossless/1.0"
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error("Catalogue unavailable");
  }

  return response.json();
}

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });

  res.end(JSON.stringify(data));
}

function makeId(identifier, filename) {
  return Buffer.from(
    JSON.stringify({ identifier, filename })
  ).toString("base64url");
}

function decodeId(id) {
  try {
    const value = JSON.parse(
      Buffer.from(id, "base64url").toString()
    );

    if (
      !/^[a-zA-Z0-9_-]+$/.test(value.identifier) ||
      typeof value.filename !== "string" ||
      value.filename.includes("..")
    ) return null;

    return value;
  } catch {
    return null;
  }
}

async function search(query) {
  const params = new URLSearchParams();

  const q = String(query || "")
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .trim()
    .slice(0, 100);

  params.set(
    "q",
    `${q || "*"} AND mediatype:audio`
  );

  params.append("fl[]", "identifier");
  params.append("fl[]", "title");
  params.append("fl[]", "creator");
  params.set("rows", "20");
  params.set("output", "json");

  const result = await getJSON(
    "https://archive.org/advancedsearch.php?" +
    params.toString()
  );

  const docs = result.response?.docs || [];

  const items = await Promise.all(
    docs.map(async doc => {
      try {
        const item = await getJSON(
          "https://archive.org/metadata/" +
          encodeURIComponent(doc.identifier)
        );

        const meta = item.metadata || {};

        if (!allowedLicense(meta.licenseurl)) {
          return null;
        }

        const file = (item.files || []).find(f =>
          typeof f.name === "string" &&
          f.name.toLowerCase().endsWith(".flac") &&
          /flac/i.test(f.format || "")
        );

        if (!file || !meta.title) return null;

        return {
          id: makeId(doc.identifier, file.name),
          title: String(meta.title),
          artist: String(meta.creator || "Unknown Artist"),
          album: String(meta.album || ""),
          format: "flac",
          audioQuality: "LOSSLESS"
        };
      } catch {
        return null;
      }
    })
  );

  return items.filter(Boolean).slice(0, 10);
}

async function stream(id) {
  const track = decodeId(id);

  if (!track) return null;

  const item = await getJSON(
    "https://archive.org/metadata/" +
    encodeURIComponent(track.identifier)
  );

  if (!allowedLicense(item.metadata?.licenseurl)) {
    return null;
  }

  const file = (item.files || []).find(f =>
    f.name === track.filename &&
    f.name.toLowerCase().endsWith(".flac") &&
    /flac/i.test(f.format || "")
  );

  if (!file) return null;

  const filename = track.filename
    .split("/")
    .map(encodeURIComponent)
    .join("/");

  return {
    url:
      "https://archive.org/download/" +
      encodeURIComponent(track.identifier) +
      "/" + filename,
    format: "flac",
    codec: "flac",
    container: "flac",
    manifest: "none",
    encrypted: false
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(
    req.url,
    `http://${req.headers.host || "localhost"}`
  );

  try {
    if (url.pathname === "/manifest.json") {
      return send(res, 200, MANIFEST);
    }

    if (url.pathname === "/health") {
      return send(res, 200, {
        status: "ok",
        addon: MANIFEST.name
      });
    }

    if (url.pathname === "/search") {
      const tracks = await search(
        url.searchParams.get("q")
      );

      return send(res, 200, { tracks });
    }

    if (url.pathname.startsWith("/stream/")) {
      const id = decodeURIComponent(
        url.pathname.slice(8)
      );

      const result = await stream(id);

      if (!result) {
        return send(res, 404, {
          error: "FLAC not found"
        });
      }

      return send(res, 200, result);
    }

    return send(res, 404, {
      error: "Not found"
    });

  } catch (error) {
    console.error(error.message);

    return send(res, 502, {
      error: "Catalogue temporarily unavailable"
    });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("BitChord Lossless started on " + PORT);
});
