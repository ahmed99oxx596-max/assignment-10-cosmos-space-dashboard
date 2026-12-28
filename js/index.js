"use strict";


const NASA_API_KEY = "DEMO_KEY";


const APOD_ENDPOINT = "https://science.nasa.gov/wp-json/wp/v2/apod-basic";
const APOD_LEGACY_ENDPOINT = "https://api.nasa.gov/planetary/apod";


const LAUNCHES_ENDPOINT = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/";
const LAUNCHES_DEV_ENDPOINT = "https://lldev.thespacedevs.com/2.3.0/launches/upcoming/";
const LAUNCH_LIMIT = 10;

const PLANETS_ENDPOINT = "https://solar-system-opendata-proxy.vercel.app/api/planets";

const AU_KM = 149597870.7;
const EARTH_MASS_KG = 5.97237e24;
const IMAGE_BASE = "./images";

/* State */
let launches = [];
let planets = [];
let selectedPlanetId = "earth";


const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/* APOD text arrives as HTML ("<strong>Explanation:</strong> ... <a href=...>"),
   so flatten it to plain text before it goes into the layout. */
function stripHtml(value) {
  if (!value) return "";
  const holder = document.createElement("div");
  holder.innerHTML = String(value);
  return (holder.textContent || "").replace(/\s+/g, " ").trim();
}

/* "Image Credit & Copyright: Daniel Lopez ( El Cielo de Canarias )" */
function tidyCredit(text) {
  return text.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s+/g, " ").trim();
}

function num(value, digits) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "N/A";
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: digits || 0,
    maximumFractionDigits: digits === undefined ? 0 : digits,
  });
}

const SUPERSCRIPT = {
  "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
};

/* 5.97237 x 10^24 -> "5.97 × 10²⁴" */
function scientific(mantissa, exponent) {
  const sup = String(exponent).split("").map((c) => SUPERSCRIPT[c] || c).join("");
  return `${Number(Number(mantissa).toFixed(2))} × 10${sup}`;
}

function isoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/* "2024-03-14" -> "March 14, 2024" */
function longDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric",
  });
}

/* "2024-03-14" -> "Mar 14, 2024" */
function shortDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", {
    year: "numeric", month: "short", day: "numeric",
  });
}


function setPickerLabel(iso) {
  const wrapper = document.querySelector(".date-input-wrapper");
  if (!wrapper) return;
  const label = wrapper.querySelector("span");
  if (label) label.textContent = iso ? shortDate(iso) : "Select a date";
}

const apodLoading = () => $("apod-loading");
let apodSpinnerMarkup = null;

/* "2024-03-14" -> "240314" (the new endpoint takes a 2-digit year in the path) */
function toPathDate(iso) {
  return iso.slice(2).replace(/-/g, "");
}

function normalizeApod(raw) {
  const mediaType = raw.media_type === "video" ? "video" : "image";
  const pageUrl = raw.permalink || "";

  /* New endpoint: url is the article page, hdurl is the image file.
     Old endpoint: url is the image file and hdurl is the big version. */
  const looksLikeFile = (u) => /^https?:\/\/\S+\.(jpe?g|png|webp|gif)(\?\S*)?$/i.test(u || "");
  let imageUrl = raw.hdurl || "";
  if (!imageUrl && looksLikeFile(raw.url)) imageUrl = raw.url;

  /* Video days: the player lives in the article HTML as a YouTube/Vimeo iframe. */
  let videoUrl = "";
  if (mediaType === "video") {
    const match = /<iframe[^>]+src=["']([^"']+)["']/i.exec(raw.basic_html || "");
    if (match) videoUrl = match[1];
    else if (/youtube\.com|youtu\.be|vimeo\.com/i.test(raw.url || "")) videoUrl = raw.url;
    if (videoUrl.startsWith("//")) videoUrl = `https:${videoUrl}`;
    videoUrl = videoUrl.replace(/^http:\/\//i, "https://");
  }

  return {
    date: raw.date,
    title: stripHtml(typeof raw.title === "object" ? raw.title.rendered : raw.title) || "Astronomy Picture of the Day",
    explanation: stripHtml(raw.explanation).replace(/^Explanation:\s*/i, ""),
    credit: tidyCredit(stripHtml(raw.credit || raw.copyright || "")),
    mediaType,
    imageUrl,
    videoUrl,
    pageUrl,
  };
}

async function fetchApod(dateIso) {
  /* Primary: the current NASA endpoint (no key needed). */
  try {
    const url = dateIso
      ? `${APOD_ENDPOINT}/${toPathDate(dateIso)}`
      : `${APOD_ENDPOINT}?per_page=1`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`APOD endpoint returned ${response.status}`);
    const payload = await response.json();
    const item = Array.isArray(payload) ? payload[0] : payload;
    if (!item || !item.date) throw new Error("APOD endpoint returned no picture");
    return normalizeApod(item);
  } catch (primaryError) {
    /* Fallback: the endpoint the course documents, with the key above. */
    const query = `api_key=${encodeURIComponent(NASA_API_KEY)}${dateIso ? `&date=${dateIso}` : ""}`;
    const response = await fetch(`${APOD_LEGACY_ENDPOINT}?${query}`);
    if (!response.ok) throw primaryError;
    return normalizeApod(await response.json());
  }
}

function showApodError(message) {
  const loading = apodLoading();
  const image = $("apod-image");
  const container = $("apod-image-container");
  if (image) image.classList.add("hidden");
  const video = container && container.querySelector("[data-apod-video]");
  if (video) video.remove();
  if (!loading) return;
  loading.innerHTML = `
    <i class="fas fa-exclamation-triangle text-4xl text-red-400 mb-4"></i>
    <p class="text-slate-400">${esc(message)}</p>
    <p class="text-slate-500 text-sm mt-2">Please try again in a moment</p>`;
  loading.classList.remove("hidden");
}

function renderApod(apod) {
  const container = $("apod-image-container");
  const loading = apodLoading();
  const image = $("apod-image");
  if (!container || !loading || !image) return;

  const overlay = container.querySelector("div.absolute.inset-0");
  const oldVideo = container.querySelector("[data-apod-video]");
  if (oldVideo) oldVideo.remove();

  /* --- the picture ---------------------------------------------------- */
  if (apod.mediaType === "video" && apod.videoUrl) {
    image.classList.add("hidden");
    loading.classList.add("hidden");
    if (overlay) overlay.classList.add("hidden");
    const frame = document.createElement("iframe");
    frame.dataset.apodVideo = "true";
    frame.src = apod.videoUrl;
    frame.title = apod.title;
    frame.className = "w-full h-full";
    frame.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
    frame.setAttribute("allowfullscreen", "");
    frame.setAttribute("frameborder", "0");
    container.appendChild(frame);
  } else {
    if (overlay) overlay.classList.remove("hidden");
    loading.classList.add("hidden");
    image.classList.remove("hidden");
    image.onload = () => {
      loading.classList.add("hidden");
      image.classList.remove("hidden");
    };
    image.onerror = () => showApodError("Could not load today's picture");
    image.src = apod.imageUrl || "";
    image.alt = apod.title;
  }

  const title = $("apod-title");
  if (title) title.textContent = apod.title;

  const pretty = longDate(apod.date);
  const heading = $("apod-date");
  if (heading) heading.textContent = `Astronomy Picture of the Day - ${pretty}`;

  const detail = $("apod-date-detail");
  if (detail) detail.innerHTML = `<i class="far fa-calendar mr-2"></i>${esc(pretty)}`;

  const info = $("apod-date-info");
  if (info) info.textContent = pretty;

  const explanation = $("apod-explanation");
  if (explanation) explanation.textContent = apod.explanation;

  const copyright = $("apod-copyright");
  if (copyright) {
    if (apod.credit) {
      copyright.innerHTML = `<i class="fas fa-copyright mr-1"></i>${esc(apod.credit)}`;
      copyright.classList.remove("hidden");
    } else {
      copyright.textContent = "Public domain - NASA";
      copyright.classList.remove("hidden");
    }
  }

  const mediaType = $("apod-media-type");
  if (mediaType) mediaType.textContent = apod.mediaType === "video" ? "Video" : "Image";

  /* --- "View Full Resolution" opens the original file ------------------ */
  const fullRes = overlay && overlay.querySelector("button");
  if (fullRes) {
    fullRes.onclick = () => {
      const target = apod.imageUrl || apod.pageUrl;
      if (target) window.open(target, "_blank", "noopener");
    };
  }
}

async function loadApod(dateIso) {
  const loading = apodLoading();
  const image = $("apod-image");
  const container = $("apod-image-container");

  if (loading) {
    if (apodSpinnerMarkup === null) apodSpinnerMarkup = loading.innerHTML;
    else loading.innerHTML = apodSpinnerMarkup;
    loading.classList.remove("hidden");
  }
  if (image) image.classList.add("hidden");
  if (container) {
    const video = container.querySelector("[data-apod-video]");
    if (video) video.remove();
  }

  try {
    const apod = await fetchApod(dateIso);
    renderApod(apod);
    if (apod.date) setPickerLabel(apod.date);
  } catch (error) {
    console.error("APOD request failed:", error);
    showApodError("Failed to load the picture of the day");
  }
}

function initApod() {
  const input = $("apod-date-input");
  const wrapper = document.querySelector(".date-input-wrapper");
  const loadButton = $("load-date-btn");
  const todayButton = $("today-apod-btn");
  if (!input || !loadButton || !todayButton) {
    console.error("APOD controls are missing from the page");
    return;
  }

  const today = isoDate(new Date());
  input.max = today;
  input.value = today;
  setPickerLabel(today);

  input.addEventListener("change", () => setPickerLabel(input.value));

  loadButton.addEventListener("click", () => {
    const chosen = input.value || today;
    loadApod(chosen);
  });

  todayButton.addEventListener("click", () => {
    input.value = isoDate(new Date());
    setPickerLabel(input.value);
    loadApod(null);
  });

  if (wrapper) {
    wrapper.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        loadApod(input.value || today);
      }
    });
  }

  loadApod(null);
}


function launchStatusColor(status) {
  const abbrev = (status && status.abbrev) || "TBD";
  const palette = {
    Go: "green", Success: "green", "In Flight": "blue",
    TBD: "yellow", TBC: "yellow", Hold: "red", Failure: "red",
  };
  return palette[abbrev] || "blue";
}

function launchDateParts(launch) {
  if (!launch.net) {
    return { date: "Date TBD", time: "Time TBD", days: null, iso: null };
  }
  const when = new Date(launch.net);
  const days = Math.ceil((when - new Date()) / 86400000);
  return {
    date: when.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    time: `${when.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`,
    days,
    iso: launch.net,
  };
}

function launchImage(launch) {
  const image = launch.image || {};
  return image.image_url || image.thumbnail_url || "";
}

function renderFeaturedLaunch(launch) {
  const host = $("featured-launch");
  if (!host) return;

  const when = launchDateParts(launch);
  const color = launchStatusColor(launch.status);
  const provider = (launch.launch_service_provider && launch.launch_service_provider.name) || "Unknown";
  const rocket = (launch.rocket && launch.rocket.configuration && launch.rocket.configuration.name) || "N/A";
  const pad = (launch.pad && launch.pad.location && launch.pad.location.name) || "Unknown";
  const country = (launch.pad && launch.pad.location && launch.pad.location.country && launch.pad.location.country.name) || "Unknown";
  const mission = (launch.mission && launch.mission.description) || "Mission details will be available closer to launch date.";
  const picture = launchImage(launch);
  const countdown = when.days !== null && when.days > 0
    ? `<div class="inline-flex items-center gap-3 px-6 py-3 bg-linear-to-r from-blue-500/20 to-purple-500/20 rounded-xl mb-6">
                      <i class="fas fa-clock text-2xl text-blue-400"></i>
                      <div>
                        <p class="text-2xl font-bold text-blue-400">${when.days}</p>
                        <p class="text-xs text-slate-400">${when.days === 1 ? "Day Until Launch" : "Days Until Launch"}</p>
                      </div>
                    </div>`
    : "";

  host.innerHTML = `
            <div class="relative bg-slate-800/30 border border-slate-700 rounded-3xl overflow-hidden group hover:border-blue-500/50 transition-all">
              <div class="absolute inset-0 bg-linear-to-r from-blue-500/10 via-purple-500/10 to-pink-500/10 opacity-0 group-hover:opacity-100 transition-opacity"></div>
              <div class="relative grid grid-cols-1 lg:grid-cols-2 gap-6 p-8">
                <div class="flex flex-col justify-between">
                  <div>
                    <div class="flex items-center gap-3 mb-4">
                      <span class="px-4 py-1.5 bg-blue-500/20 text-blue-400 rounded-full text-sm font-semibold flex items-center gap-2">
                        <i class="fas fa-star"></i>
                        Featured Launch
                      </span>
                      <span class="px-4 py-1.5 bg-${color}-500/20 text-${color}-400 rounded-full text-sm font-semibold">
                        ${esc((launch.status && launch.status.abbrev) || "TBD")}
                      </span>
                    </div>
                    <h3 class="text-3xl font-bold mb-3 leading-tight">${esc(launch.name)}</h3>
                    <div class="flex flex-col xl:flex-row xl:items-center gap-4 mb-6 text-slate-400">
                      <div class="flex items-center gap-2">
                        <i class="fas fa-building"></i>
                        <span>${esc(provider)}</span>
                      </div>
                      <div class="flex items-center gap-2">
                        <i class="fas fa-rocket"></i>
                        <span>${esc(rocket)}</span>
                      </div>
                    </div>
                    ${countdown}
                    <div class="grid xl:grid-cols-2 gap-4 mb-6">
                      <div class="bg-slate-900/50 rounded-xl p-4">
                        <p class="text-xs text-slate-400 mb-1 flex items-center gap-2">
                          <i class="fas fa-calendar"></i>
                          Launch Date
                        </p>
                        <p class="font-semibold">${esc(when.date)}</p>
                      </div>
                      <div class="bg-slate-900/50 rounded-xl p-4">
                        <p class="text-xs text-slate-400 mb-1 flex items-center gap-2">
                          <i class="fas fa-clock"></i>
                          Launch Time
                        </p>
                        <p class="font-semibold">${esc(when.time)}</p>
                      </div>
                      <div class="bg-slate-900/50 rounded-xl p-4">
                        <p class="text-xs text-slate-400 mb-1 flex items-center gap-2">
                          <i class="fas fa-map-marker-alt"></i>
                          Location
                        </p>
                        <p class="font-semibold text-sm">${esc(pad)}</p>
                      </div>
                      <div class="bg-slate-900/50 rounded-xl p-4">
                        <p class="text-xs text-slate-400 mb-1 flex items-center gap-2">
                          <i class="fas fa-globe"></i>
                          Country
                        </p>
                        <p class="font-semibold">${esc(country)}</p>
                      </div>
                    </div>
                    <p class="text-slate-300 leading-relaxed mb-6">${esc(mission)}</p>
                  </div>
                  <div class="flex flex-col md:flex-row gap-3">
                    <button data-launch-url="${esc(launch.url || "")}" class="js-launch-details flex-1 self-start md:self-center px-6 py-3 bg-blue-500 rounded-xl hover:bg-blue-600 transition-colors font-semibold flex items-center justify-center gap-2">
                      <i class="fas fa-info-circle"></i>
                      View Full Details
                    </button>
                    <div class="icons self-end md:self-center">
                      <button class="px-4 py-3 bg-slate-700 rounded-xl hover:bg-slate-600 transition-colors">
                        <i class="far fa-heart"></i>
                      </button>
                      <button class="px-4 py-3 bg-slate-700 rounded-xl hover:bg-slate-600 transition-colors">
                        <i class="fas fa-bell"></i>
                      </button>
                    </div>
                  </div>
                </div>
                <div class="relative">
                  <div class="relative h-full min-h-[400px] rounded-2xl overflow-hidden bg-slate-900/50">
                    ${picture
                      ? `<img src="${esc(picture)}" alt="${esc(launch.name)}" class="w-full h-full object-cover" onerror="this.onerror=null;this.src='${IMAGE_BASE}launch-placeholder.png';" />`
                      : `<div class="flex items-center justify-center h-full min-h-[400px] bg-slate-800">
                      <i class="fas fa-rocket text-9xl text-slate-700/50"></i>
                    </div>`}
                    <div class="absolute inset-0 bg-linear-to-t from-slate-900 via-transparent to-transparent"></div>
                  </div>
                </div>
              </div>
            </div>`;

  wireDetailsButton(host);
}

function renderLaunchCard(launch) {
  const when = launchDateParts(launch);
  const color = launchStatusColor(launch.status);
  const provider = (launch.launch_service_provider && launch.launch_service_provider.name) || "Unknown";
  const rocket = (launch.rocket && launch.rocket.configuration && launch.rocket.configuration.name) || "N/A";
  const pad = (launch.pad && launch.pad.location && launch.pad.location.name) || "Unknown";
  const picture = launchImage(launch);

  return `
            <div class="bg-slate-800/50 border border-slate-700 rounded-2xl overflow-hidden hover:border-blue-500/30 transition-all group cursor-pointer">
              <div class="relative h-48 ${picture ? "" : "bg-slate-900/50 flex items-center justify-center"}">
                ${picture
                  ? `<img src="${esc(picture)}" alt="${esc(launch.name)}" class="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" onerror="this.onerror=null;this.src='${IMAGE_BASE}launch-placeholder.png';" />`
                  : `<i class="fas fa-rocket text-5xl text-slate-700"></i>`}
                <div class="absolute top-3 right-3">
                  <span class="px-3 py-1 bg-${color}-500/90 text-white backdrop-blur-sm rounded-full text-xs font-semibold">
                    ${esc((launch.status && launch.status.abbrev) || "TBD")}
                  </span>
                </div>
              </div>
              <div class="p-5">
                <div class="mb-3">
                  <h4 class="font-bold text-lg mb-2 line-clamp-2 group-hover:text-blue-400 transition-colors">
                    ${esc(launch.name)}
                  </h4>
                  <p class="text-sm text-slate-400 flex items-center gap-2">
                    <i class="fas fa-building text-xs"></i>
                    ${esc(provider)}
                  </p>
                </div>
                <div class="space-y-2 mb-4">
                  <div class="flex items-center gap-2 text-sm">
                    <i class="fas fa-calendar text-slate-500 w-4"></i>
                    <span class="text-slate-300">${esc(when.date)}</span>
                  </div>
                  <div class="flex items-center gap-2 text-sm">
                    <i class="fas fa-clock text-slate-500 w-4"></i>
                    <span class="text-slate-300">${esc(when.time)}</span>
                  </div>
                  <div class="flex items-center gap-2 text-sm">
                    <i class="fas fa-rocket text-slate-500 w-4"></i>
                    <span class="text-slate-300">${esc(rocket)}</span>
                  </div>
                  <div class="flex items-center gap-2 text-sm">
                    <i class="fas fa-map-marker-alt text-slate-500 w-4"></i>
                    <span class="text-slate-300 line-clamp-1">${esc(pad)}</span>
                  </div>
                </div>
                <div class="flex items-center gap-2 pt-4 border-t border-slate-700">
                  <button data-launch-url="${esc(launch.url || "")}" class="js-launch-details flex-1 px-4 py-2 bg-slate-700 rounded-lg hover:bg-slate-600 transition-colors text-sm font-semibold">
                    Details
                  </button>
                  <button class="px-3 py-2 bg-slate-700 rounded-lg hover:bg-slate-600 transition-colors">
                    <i class="far fa-heart"></i>
                  </button>
                </div>
              </div>
            </div>`;
}

function wireDetailsButton(scope) {
  scope.querySelectorAll(".js-launch-details").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const url = button.dataset.launchUrl;
      if (url) window.open(url, "_blank", "noopener");
    });
  });
}

function renderLaunches() {
  const featuredHost = $("featured-launch");
  const grid = $("launches-grid");
  if (!featuredHost || !grid) return;

  if (!launches.length) {
    const empty = `
            <div class="col-span-full text-center py-12">
                <i class="fas fa-exclamation-triangle text-red-400 text-5xl mb-4"></i>
                <p class="text-slate-400 text-lg">No upcoming launches came back</p>
                <p class="text-slate-500 text-sm mt-2">Please try again later</p>
            </div>`;
    featuredHost.innerHTML = "";
    grid.innerHTML = empty;
    return;
  }

  /* The API's "upcoming" list starts with the launch that just flew, so the
     featured one is the first launch still ahead of us. */
  const now = Date.now();
  const featured = launches.find((launch) => launch.net && new Date(launch.net).getTime() > now) || launches[0];
  const rest = launches.filter((launch) => launch !== featured);

  renderFeaturedLaunch(featured);
  grid.innerHTML = rest.map(renderLaunchCard).join("");
  wireDetailsButton(grid);

  const count = launches.length;
  const headerCount = $("launches-count");
  const mobileCount = $("launches-count-mobile");
  if (headerCount) headerCount.textContent = `${count} Launches`;
  if (mobileCount) mobileCount.textContent = String(count);
}

async function fetchLaunches() {
  const query = `?limit=${LAUNCH_LIMIT}`;
  let payload;
  try {
    const response = await fetch(`${LAUNCHES_ENDPOINT}${query}`);
    if (!response.ok) throw new Error(`Launch Library returned ${response.status}`);
    payload = await response.json();
  } catch (primaryError) {
    console.warn("Production Launch Library failed, trying the dev host:", primaryError);
    const response = await fetch(`${LAUNCHES_DEV_ENDPOINT}${query}`);
    if (!response.ok) throw primaryError;
    payload = await response.json();
  }
  launches = Array.isArray(payload.results) ? payload.results : [];
  renderLaunches();
}

async function initLaunches() {
  try {
    await fetchLaunches();
  } catch (error) {
    console.error("Launches request failed:", error);
    const message = `
            <div class="col-span-full text-center py-12">
                <i class="fas fa-exclamation-triangle text-red-400 text-5xl mb-4"></i>
                <p class="text-slate-400 text-lg">Failed to load launches data</p>
                <p class="text-slate-500 text-sm mt-2">Please try again later</p>
            </div>`;
    const featuredHost = $("featured-launch");
    const grid = $("launches-grid");
    if (featuredHost) featuredHost.innerHTML = "";
    if (grid) grid.innerHTML = message;
  }
}


const PLANET_STYLE = {
  mercury: { color: "#eab308", type: "Terrestrial", pill: "bg-orange-500/50 text-orange-200" },
  venus: { color: "#f97316", type: "Terrestrial", pill: "bg-orange-500/50 text-orange-200" },
  earth: { color: "#3b82f6", type: "Terrestrial", pill: "bg-blue-500/50 text-blue-200" },
  mars: { color: "#ef4444", type: "Terrestrial", pill: "bg-orange-500/50 text-orange-200" },
  jupiter: { color: "#fb923c", type: "Gas Giant", pill: "bg-yellow-500/50 text-yellow-200" },
  saturn: { color: "#facc15", type: "Gas Giant", pill: "bg-yellow-500/50 text-yellow-200" },
  uranus: { color: "#06b6d4", type: "Ice Giant", pill: "bg-cyan-500/50 text-cyan-200" },
  neptune: { color: "#2563eb", type: "Ice Giant", pill: "bg-blue-500/50 text-blue-200" },
};

const PLANET_ORDER = ["mercury", "venus", "earth", "mars", "jupiter", "saturn", "uranus", "neptune"];

const PLANET_BLURBS = {
  mercury: "Mercury is the smallest planet in the Solar System and the closest to the Sun. Its surface is heavily cratered and it swings through wild temperature extremes between day and night.",
  venus: "Venus is the second planet from the Sun and the hottest in the Solar System. A runaway greenhouse effect keeps its surface above 460 °C under clouds of sulphuric acid.",
  earth: "Earth is the third planet from the Sun and the only astronomical object known to harbour life. About 71% of its surface is water, and its atmosphere and magnetic field shelter the biosphere.",
  mars: "Mars is the fourth planet from the Sun and the second smallest. Iron oxide dust gives it its red colour, and it hosts the tallest volcano and the deepest canyon yet found in the Solar System.",
  jupiter: "Jupiter is the fifth planet from the Sun and by far the largest, a gas giant more massive than all the other planets combined. Its Great Red Spot is a storm wider than Earth.",
  saturn: "Saturn is the sixth planet from the Sun and the second largest. It is the least dense planet in the Solar System, and its ring system is made almost entirely of water ice.",
  uranus: "Uranus is the seventh planet from the Sun. It rotates on its side, tipped almost 98 degrees, so each pole spends 42 years in sunlight and 42 years in darkness.",
  neptune: "Neptune is the eighth and farthest planet from the Sun. It was found by mathematics before it was seen, and its winds are the fastest measured anywhere in the Solar System.",
};

function planetKey(body) {
  return (body.englishName || "").toLowerCase();
}

function sortPlanets(list) {
  return list.slice().sort((a, b) => PLANET_ORDER.indexOf(planetKey(a)) - PLANET_ORDER.indexOf(planetKey(b)));
}

/* Kelvin in the API, Celsius in the design. */
function kelvinToCelsius(kelvin) {
  if (!kelvin && kelvin !== 0) return "N/A";
  return `${Math.round(kelvin - 273.15)}°C`;
}

function orbitalPeriod(dayCount) {
  if (!dayCount) return "N/A";
  if (dayCount > 730) return `${(dayCount / 365.25).toFixed(1)} years`;
  return `${dayCount.toFixed(2)} days`;
}

function rotationPeriod(hours) {
  if (!hours && hours !== 0) return "N/A";
  const retrograde = hours < 0;
  const absolute = Math.abs(hours);
  const text = absolute > 96
    ? `${(absolute / 24).toFixed(1)} days`
    : `${absolute.toFixed(2)} hours`;
  return retrograde ? `${text} (retrograde)` : text;
}

function planetFacts(body) {
  const facts = [];
  if (body.meanRadius) facts.push(`Mean radius of ${num(body.meanRadius)} km`);
  if (body.gravity) facts.push(`Surface gravity ${body.gravity.toFixed(2)} m/s²`);
  if (body.density) facts.push(`Density ${body.density.toFixed(2)} g/cm³`);
  if (body.axialTilt) facts.push(`Axial tilt of ${body.axialTilt.toFixed(2)}°`);
  if (body.moons && body.moons.length) facts.push(`${body.moons.length} confirmed moons`);
  return facts.slice(0, 4);
}

function showPlanet(body) {
  if (!body) return;
  selectedPlanetId = body.id;

  const key = planetKey(body);
  const image = $("planet-detail-image");
  if (image) {
    image.src = `${IMAGE_BASE}${key}.png`;
    image.alt = `${body.englishName} planet detailed realistic render with clouds and continents`;
  }

  const name = $("planet-detail-name");
  if (name) name.textContent = body.englishName;

  const description = $("planet-detail-description");
  if (description) description.textContent = PLANET_BLURBS[key] || `${body.englishName} is one of the eight planets of the Solar System.`;

  const setText = (id, value) => {
    const node = $(id);
    if (node) node.textContent = value;
  };

  setText("planet-distance", body.semimajorAxis != null ? `${(body.semimajorAxis / 1e6).toFixed(1)}M km` : "N/A");
  setText("planet-radius", body.meanRadius != null ? `${num(body.meanRadius)} km` : "N/A");
  setText("planet-mass", body.mass ? `${scientific(body.mass.massValue, body.mass.massExponent)} kg` : "N/A");
  setText("planet-density", body.density != null ? `${body.density.toFixed(2)} g/cm³` : "N/A");
  setText("planet-orbital-period", orbitalPeriod(body.sideralOrbit));
  setText("planet-rotation", rotationPeriod(body.sideralRotation));
  setText("planet-moons", body.moons ? String(body.moons.length) : "0");
  setText("planet-gravity", body.gravity != null ? `${body.gravity.toFixed(2)} m/s²` : "N/A");

  setText("planet-discoverer", body.discoveredBy || "Known since antiquity");
  setText("planet-discovery-date", body.discoveryDate || "Ancient");
  setText("planet-body-type", body.bodyType || "Planet");
  setText("planet-volume", body.vol != null ? `${scientific(body.vol.volValue, body.vol.volExponent)} km³` : "N/A");

  setText("planet-perihelion", body.perihelion != null ? `${(body.perihelion / 1e6).toFixed(1)}M km` : "N/A");
  setText("planet-aphelion", body.aphelion != null ? `${(body.aphelion / 1e6).toFixed(1)}M km` : "N/A");
  setText("planet-eccentricity", body.eccentricity != null ? body.eccentricity.toFixed(4) : "N/A");
  setText("planet-inclination", body.inclination != null ? `${body.inclination.toFixed(2)}°` : "N/A");
  setText("planet-axial-tilt", body.axialTilt != null ? `${body.axialTilt.toFixed(2)}°` : "N/A");
  setText("planet-temp", kelvinToCelsius(body.avgTemp));
  setText("planet-escape", body.escape != null ? `${(body.escape / 1000).toFixed(1)} km/s` : "N/A");

  const facts = $("planet-facts");
  if (facts) {
    facts.innerHTML = planetFacts(body).map((fact) => `
                  <li class="flex items-start">
                    <i class="fas fa-check text-green-400 mt-1 mr-2"></i>
                    <span class="text-slate-300">${esc(fact)}</span>
                  </li>`).join("");
  }

  document.querySelectorAll("#planets-grid .planet-card").forEach((card) => {
    card.classList.toggle("ring-1", card.dataset.planetId === key);
    card.classList.toggle("ring-blue-500/50", card.dataset.planetId === key);
  });
}

function renderPlanetCards() {
  document.querySelectorAll("#planets-grid .planet-card").forEach((card) => {
    const id = card.dataset.planetId;
    const body = planets.find((planet) => planetKey(planet) === id);
    if (!body) return;

    
    const distance = card.querySelector("p");
    if (distance && body.semimajorAxis) {
      distance.textContent = `${(body.semimajorAxis / AU_KM).toFixed(2)} AU`;
    }

    card.addEventListener("click", () => showPlanet(body));
  });
}

function renderComparisonTable() {
  const body = $("planet-comparison-tbody");
  if (!body) return;

  body.innerHTML = planets.map((planet) => {
    const key = planetKey(planet);
    const style = PLANET_STYLE[key] || { color: "#64748b", type: "Planet", pill: "bg-slate-700 text-slate-200" };
    const distance = planet.semimajorAxis ? (planet.semimajorAxis / AU_KM).toFixed(2) : "N/A";
    const diameter = planet.meanRadius ? num(planet.meanRadius * 2) : "N/A";
    const massKg = planet.mass ? planet.mass.massValue * Math.pow(10, planet.mass.massExponent) : null;
    const massEarth = massKg ? (massKg / EARTH_MASS_KG).toFixed(3) : "N/A";
    const moons = planet.moons ? planet.moons.length : 0;
    const highlight = key === "earth" ? " bg-blue-500/5" : "";

    return `
                    <tr class="hover:bg-slate-800/30 transition-colors${highlight}">
                      <td class="px-4 md:px-6 py-3 md:py-4 sticky left-0 bg-slate-800 z-10">
                        <div class="flex items-center space-x-2 md:space-x-3">
                          <div class="w-6 h-6 md:w-8 md:h-8 rounded-full flex-shrink-0" style="background-color: ${style.color}"></div>
                          <span class="font-semibold text-sm md:text-base whitespace-nowrap">${esc(planet.englishName)}</span>
                        </div>
                      </td>
                      <td class="px-4 md:px-6 py-3 md:py-4 text-slate-300 text-sm md:text-base whitespace-nowrap">${distance}</td>
                      <td class="px-4 md:px-6 py-3 md:py-4 text-slate-300 text-sm md:text-base whitespace-nowrap">${diameter}</td>
                      <td class="px-4 md:px-6 py-3 md:py-4 text-slate-300 text-sm md:text-base whitespace-nowrap">${massEarth}</td>
                      <td class="px-4 md:px-6 py-3 md:py-4 text-slate-300 text-sm md:text-base whitespace-nowrap">${orbitalPeriod(planet.sideralOrbit)}</td>
                      <td class="px-4 md:px-6 py-3 md:py-4 text-slate-300 text-sm md:text-base whitespace-nowrap">${moons}</td>
                      <td class="px-4 md:px-6 py-3 md:py-4 whitespace-nowrap">
                        <span class="px-2 py-1 rounded text-xs ${style.pill}">${style.type}</span>
                      </td>
                    </tr>`;
  }).join("");
}

function renderPlanets() {
  renderPlanetCards();
  renderComparisonTable();
  const earth = planets.find((planet) => planetKey(planet) === "earth") || planets[0];
  if (earth) showPlanet(earth);
}

async function initPlanets() {
  try {
    const response = await fetch(PLANETS_ENDPOINT);
    if (!response.ok) throw new Error(`Planets endpoint returned ${response.status}`);
    const payload = await response.json();
    const bodies = Array.isArray(payload.bodies) ? payload.bodies : [];
    planets = sortPlanets(bodies.filter((body) => body.isPlanet === true));
    renderPlanets();
  } catch (error) {
    console.error("Planets request failed:", error);
    const grid = $("planets-grid");
    if (grid) {
      grid.innerHTML = `
            <div class="col-span-full text-center py-8">
                <i class="fas fa-exclamation-triangle text-red-400 text-4xl mb-4"></i>
                <p class="text-slate-400">Failed to load planets data. Please try again later.</p>
            </div>`;
    }
  }
}


let closeSidebar = () => {};

function initNavigation() {
  const links = document.querySelectorAll(".nav-link");
  const sections = document.querySelectorAll(".app-section");

  const show = (name) => {
    sections.forEach((section) => {
      section.classList.toggle("hidden", section.dataset.section !== name);
    });
    links.forEach((link) => {
      const active = link.dataset.section === name;
      link.classList.toggle("bg-blue-500/10", active);
      link.classList.toggle("text-blue-400", active);
      link.classList.toggle("text-slate-300", !active);
      link.classList.toggle("hover:bg-slate-800", !active);
    });
    window.scrollTo(0, 0);
  };

  links.forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      show(link.dataset.section);
      closeSidebar();
    });
  });

  show("today-in-space");
}

function initSidebar() {
  const sidebar = $("sidebar");
  const toggle = $("sidebar-toggle");
  if (!sidebar || !toggle) return;

  let overlay = null;

  closeSidebar = () => {
    sidebar.classList.remove("sidebar-open");
    if (overlay) {
      overlay.remove();
      overlay = null;
    }
  };

  const openSidebar = () => {
    sidebar.classList.add("sidebar-open");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "sidebar-overlay";
      overlay.addEventListener("click", closeSidebar);
      document.body.appendChild(overlay);
    }
  };

  toggle.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (sidebar.classList.contains("sidebar-open")) closeSidebar();
    else openSidebar();
  });
}


function init() {
  initNavigation();
  initSidebar();
  initApod();
  initLaunches();
  initPlanets();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
