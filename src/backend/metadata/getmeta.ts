import {
  anilistToMWMeta,
  decodeAnilistId,
  decodeLegacyMalUrlId,
  getAnimeDetails,
  getAnimeDetailsByMalId,
  type AniListMedia,
} from "./anilist";
import {
  TMDBIdToUrlId,
  TMDBMediaToMediaType,
  formatTMDBMeta,
  getEpisodes,
  getMediaDetails,
  getMediaPoster,
  getMovieFromExternalId,
  mediaTypeToTMDB,
} from "./tmdb";
import { MWMediaMeta, MWMediaType } from "./types/mw";
import {
  TMDBContentTypes,
  TMDBMediaResult,
  TMDBMovieData,
  TMDBSeasonMetaResult,
  TMDBShowData,
} from "./types/tmdb";

export interface DetailedMeta {
  meta: MWMediaMeta;
  imdbId?: string;
  tmdbId?: string;
  /** Anime only: the MAL id cross-linked on AniList (media.idMal).
   * Used EXCLUSIVELY by the Zimto anime streaming server to build its
   * /api/ani/{category}/{malId}/{episode} stream URLs — the metadata
   * itself always comes from AniList. */
  malId?: string;
}

export function formatTMDBMetaResult(
  details: TMDBShowData | TMDBMovieData,
  type: MWMediaType,
): TMDBMediaResult {
  if (type === MWMediaType.MOVIE) {
    const movie = details as TMDBMovieData;
    return {
      id: details.id,
      title: movie.title,
      object_type: mediaTypeToTMDB(type),
      poster: getMediaPoster(movie.poster_path) ?? undefined,
      original_release_date: new Date(movie.release_date),
      overview: movie.overview || undefined,
    };
  }
  if (type === MWMediaType.SERIES) {
    const show = details as TMDBShowData;
    return {
      id: details.id,
      title: show.name,
      object_type: mediaTypeToTMDB(type),
      seasons: show.seasons.map((v) => ({
        id: v.id,
        season_number: v.season_number,
        title: v.name,
      })),
      poster: getMediaPoster(show.poster_path) ?? undefined,
      original_release_date: new Date(show.first_air_date),
      overview: show.overview,
    };
  }

  throw new Error("unsupported type");
}

export async function getMetaFromId(
  type: MWMediaType,
  id: string,
  seasonId?: string,
): Promise<DetailedMeta | null> {
  // ── AniList anime path (the ONLY anime metadata source) ──
  // Accepts, in priority order:
  //   • "anilist-{id}-{slug}"  → AniList Media(id:)
  //   • "mal-{id}-{slug}"      → legacy URL scheme, resolved via
  //                              AniList Media(idMal:) — no MAL API
  //   • bare numeric id        → treated as an AniList id
  if (type === MWMediaType.ANIME) {
    const raw = id.trim();

    let media: AniListMedia | null = null;
    if (raw.startsWith("anilist-")) {
      const parsed = decodeAnilistId(raw);
      if (!parsed) return null;
      media = await getAnimeDetails(parsed.id);
    } else if (raw.startsWith("mal-")) {
      const parsed = decodeLegacyMalUrlId(raw);
      if (!parsed) return null;
      media = await getAnimeDetailsByMalId(parsed.id);
    } else {
      const anilistId = parseInt(raw, 10);
      if (Number.isNaN(anilistId)) return null;
      media = await getAnimeDetails(anilistId);
    }

    if (!media) return null;

    const meta = anilistToMWMeta(media);
    // NOTE: tmdbId is deliberately NOT set for anime. The canonical
    // identifier is the AniList URL id ("anilist-21-one-piece"), which
    // usePlayerMeta assigns to PlayerMeta.tmdbId when m.tmdbId is
    // absent — keeping progress/booking keys namespaced away from real
    // TMDB ids (a bare AniList id like "21" could collide with TMDB id
    // 21). The AniList cross-linked MAL id is forwarded separately so
    // the Zimto streaming server can build its stream URLs.
    return {
      meta,
      malId: media.idMal != null ? String(media.idMal) : undefined,
    };
  }

  // ── TMDB movie/series path ──
  const details = await getMediaDetails(id, mediaTypeToTMDB(type));

  if (!details) return null;

  const imdbId = details.external_ids.imdb_id ?? undefined;

  let seasonData: TMDBSeasonMetaResult | undefined;

  if (type === MWMediaType.SERIES) {
    const seasons = (details as TMDBShowData).seasons;

    let selectedSeason = seasons.find((v) => v.id.toString() === seasonId);
    if (!selectedSeason) {
      selectedSeason = seasons.find((v) => v.season_number === 1);
    }

    if (selectedSeason) {
      const episodes = await getEpisodes(
        details.id.toString(),
        selectedSeason.season_number,
      );

      seasonData = {
        id: selectedSeason.id.toString(),
        season_number: selectedSeason.season_number,
        title: selectedSeason.name,
        episodes,
      };
    }
  }

  const tmdbmeta = formatTMDBMetaResult(details, type);
  if (!tmdbmeta) return null;
  const meta = formatTMDBMeta(tmdbmeta, seasonData);
  if (!meta) return null;

  return {
    meta,
    imdbId,
    tmdbId: id,
  };
}

// The JustWatch API integration was removed — it was only ever used to
// resolve ancient movie-web "/media/JW/{id}" links and the v2 watched-store
// migration, neither of which exist on this deployment. Legacy meta is
// no longer resolvable; callers treat null as "cannot convert".
export async function getLegacyMetaFromId(
  type: MWMediaType,
  id: string,
  seasonId?: string,
): Promise<DetailedMeta | null> {
  return null;
}

export function isLegacyUrl(url: string): boolean {
  if (url.startsWith("/media/JW") || url.startsWith("/media/tmdb-show"))
    return true;
  return false;
}

export function isLegacyMediaType(url: string): boolean {
  if (url.startsWith("/media/tmdb-show")) return true;
  return false;
}

export async function convertLegacyUrl(
  url: string,
): Promise<string | undefined> {
  if (!isLegacyUrl(url)) return undefined;

  const urlParts = url.split("/").slice(2);
  const [, type, id] = urlParts[0].split("-", 3);
  const suffix = urlParts
    .slice(1)
    .map((v) => `/${v}`)
    .join("");

  if (isLegacyMediaType(url)) {
    const details = await getMediaDetails(id, TMDBContentTypes.TV);
    return `/media/${TMDBIdToUrlId(
      MWMediaType.SERIES,
      details.id.toString(),
      details.name,
    )}${suffix}`;
  }

  const mediaType = TMDBMediaToMediaType(type as TMDBContentTypes);
  const meta = await getLegacyMetaFromId(mediaType, id);

  if (!meta) return undefined;
  const { tmdbId, imdbId } = meta;
  if (!tmdbId && !imdbId) return undefined;

  // movies always have an imdb id on tmdb
  if (imdbId && mediaType === MWMediaType.MOVIE) {
    const movieId = await getMovieFromExternalId(imdbId);
    if (movieId) {
      return `/media/${TMDBIdToUrlId(mediaType, movieId, meta.meta.title)}`;
    }

    if (tmdbId) {
      return `/media/${TMDBIdToUrlId(mediaType, tmdbId, meta.meta.title)}`;
    }
  }
}
