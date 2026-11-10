import classNames from "classnames";
import { t } from "i18next";
import { useRef } from "react";
import { useNavigate } from "react-router-dom";

import { Button } from "@/components/buttons/Button";
import { WideContainer } from "@/components/layout/WideContainer";
import { useDiscoverStore } from "@/stores/discover";
import { useOverlayStack } from "@/stores/interface/overlayStack";
import { useProgressStore } from "@/stores/progress";
import { MediaItem } from "@/utils/mediaTypes";

import { AnimeMediaCarousel } from "./components/AnimeMediaCarousel";
import { DiscoverNavigation } from "./components/DiscoverNavigation";
import type { FeaturedMedia } from "./components/FeaturedCarousel";
import { MediaCarousel } from "./components/MediaCarousel";
import { ScrollToTopButton } from "./components/ScrollToTopButton";

// ── Fixed provider rails (TMDB watch-provider ids) ────────────────
const NETFLIX = { name: "Netflix", id: "8" };
const PRIME_VIDEO = { name: "Prime Video", id: "10" };
const DISNEY_PLUS = { name: "Disney+", id: "337" };

// ── Fixed genre rails (TMDB genre ids), mirroring the reference site ──
const MOVIE_GENRE_RAILS = [
  { id: 28, name: "Action" },
  { id: 12, name: "Adventure" },
  { id: 16, name: "Animation" },
  { id: 35, name: "Comedy" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentary" },
  { id: 18, name: "Drama" },
  { id: 10751, name: "Family" },
  { id: 14, name: "Fantasy" },
  { id: 36, name: "History" },
  { id: 27, name: "Horror" },
  { id: 9648, name: "Mystery" },
  { id: 10749, name: "Romance" },
  { id: 878, name: "Sci-Fi & Fantasy" },
  { id: 53, name: "Thriller" },
  { id: 37, name: "Western" },
];

const TV_GENRE_RAILS = [
  { id: 18, name: "Drama" },
  { id: 35, name: "Comedy" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentary" },
  { id: 9648, name: "Mystery" },
  { id: 10764, name: "Reality" },
  { id: 10765, name: "Sci-Fi & Fantasy" },
];

export function DiscoverContent() {
  const { selectedCategory, setSelectedCategory } = useDiscoverStore();
  const navigate = useNavigate();
  const { showModal } = useOverlayStack();
  const carouselRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const progressItems = useProgressStore((state) => state.items);

  // Only load data for the active tab
  const isMoviesTab = selectedCategory === "movies";
  const isTVShowsTab = selectedCategory === "tvshows";
  const isAnimeTab = selectedCategory === "anime";
  const isEditorPicksTab = selectedCategory === "editorpicks";

  const handleCategoryChange = (category: string) => {
    setSelectedCategory(
      category as "movies" | "tvshows" | "anime" | "editorpicks",
    );
  };

  const handleShowDetails = async (media: MediaItem | FeaturedMedia) => {
    // MAL IDs are "mal-{id}-{slug}" — extract the numeric id
    const mediaId = media.id?.toString() ?? "";
    const isAnime = mediaId.startsWith("mal-");
    const numericId = isAnime
      ? parseInt(mediaId.split("-")[1], 10)
      : Number(mediaId);
    showModal("discover-details", {
      id: numericId,
      type: isAnime ? "anime" : media.type === "movie" ? "movie" : "show",
    });
  };

  const movieProgressItems = Object.entries(progressItems || {}).filter(
    ([_, item]) => item.type === "movie",
  );
  const tvProgressItems = Object.entries(progressItems || {}).filter(
    ([_, item]) => item.type === "show",
  );

  // Render Movies content — every rail renders eagerly (no lazy mount)
  const renderMoviesContent = () => {
    const carousels = [];

    // Movie Recommendations - only show if there are movie progress items
    if (movieProgressItems.length > 0) {
      carousels.push(
        <MediaCarousel
          key="movie-recommendations"
          content={{ type: "recommendations" }}
          isTVShow={false}
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          moreContent
          showRecommendations
        />,
      );
    }

    // Top 10 Movies
    carousels.push(
      <MediaCarousel
        key="movie-top10"
        content={{ type: "top10", fallback: "popular" }}
        isTVShow={false}
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        titleOverride={t("discover.carousel.title.top10Today")}
        moreContent
      />,
    );

    // Trending now
    carousels.push(
      <MediaCarousel
        key="movie-trending"
        content={{ type: "trending", fallback: "popular" }}
        isTVShow={false}
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        titleOverride={t("discover.carousel.title.trending")}
        moreContent
      />,
    );

    // Latest Releases
    carousels.push(
      <MediaCarousel
        key="movie-latest"
        content={{ type: "latest", fallback: "nowPlaying" }}
        isTVShow={false}
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        moreContent
      />,
    );

    // Fixed provider rails — Netflix / Prime Video / Disney+
    for (const provider of [NETFLIX, PRIME_VIDEO, DISNEY_PLUS]) {
      carousels.push(
        <MediaCarousel
          key={`movie-provider-${provider.id}`}
          content={{ type: "provider" }}
          isTVShow={false}
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          lockedProvider={provider}
          titleOverride={provider.name}
          moreContent
        />,
      );
    }

    // Top Rated
    carousels.push(
      <MediaCarousel
        key="movie-top-rated"
        content={{ type: "topRated" }}
        isTVShow={false}
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        moreContent
      />,
    );

    // Fixed genre rails — "Action movies", "Comedy movies", ...
    for (const genre of MOVIE_GENRE_RAILS) {
      carousels.push(
        <MediaCarousel
          key={`movie-genre-${genre.id}`}
          content={{ type: "genre" }}
          isTVShow={false}
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          lockedGenre={genre}
          titleOverride={`${genre.name} Movies`}
          moreContent
        />,
      );
    }

    return carousels;
  };

  // Render TV Shows content — every rail renders eagerly (no lazy mount)
  const renderTVShowsContent = () => {
    const carousels = [];

    // TV Show Recommendations - only show if there are TV show progress items
    if (tvProgressItems.length > 0) {
      carousels.push(
        <MediaCarousel
          key="tv-recommendations"
          content={{ type: "recommendations" }}
          isTVShow
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          moreContent
          showRecommendations
        />,
      );
    }

    // Top 10 TV Shows
    carousels.push(
      <MediaCarousel
        key="tv-top10"
        content={{ type: "top10", fallback: "popular" }}
        isTVShow
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        titleOverride={t("discover.carousel.title.top10Today")}
        moreContent
      />,
    );

    // Trending now
    carousels.push(
      <MediaCarousel
        key="tv-trending"
        content={{ type: "trending", fallback: "popular" }}
        isTVShow
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        titleOverride={t("discover.carousel.title.trending")}
        moreContent
      />,
    );

    // On Air
    carousels.push(
      <MediaCarousel
        key="tv-on-air"
        content={{ type: "latesttv", fallback: "onTheAir" }}
        isTVShow
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        moreContent
      />,
    );

    // New Shows — recently premiered series
    carousels.push(
      <MediaCarousel
        key="tv-new-shows"
        content={{ type: "newShows", fallback: "popular" }}
        isTVShow
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        titleOverride={t("discover.carousel.title.newShows")}
        moreContent
      />,
    );

    // Fixed provider rails — Netflix / Prime Video / Disney+
    for (const provider of [NETFLIX, PRIME_VIDEO, DISNEY_PLUS]) {
      carousels.push(
        <MediaCarousel
          key={`tv-provider-${provider.id}`}
          content={{ type: "provider" }}
          isTVShow
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          lockedProvider={provider}
          titleOverride={provider.name}
          moreContent
        />,
      );
    }

    // Top Rated
    carousels.push(
      <MediaCarousel
        key="tv-top-rated"
        content={{ type: "topRated" }}
        isTVShow
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        moreContent
      />,
    );

    // Popular
    carousels.push(
      <MediaCarousel
        key="tv-popular"
        content={{ type: "popular" }}
        isTVShow
        carouselRefs={carouselRefs}
        onShowDetails={handleShowDetails}
        moreContent
      />,
    );

    // Fixed genre rails — "Drama TV", "Comedy TV", ...
    for (const genre of TV_GENRE_RAILS) {
      carousels.push(
        <MediaCarousel
          key={`tv-genre-${genre.id}`}
          content={{ type: "genre" }}
          isTVShow
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          lockedGenre={genre}
          titleOverride={`${genre.name} TV`}
          moreContent
        />,
      );
    }

    return carousels;
  };

  // Render Anime content
  const renderAnimeContent = () => {
    return (
      <>
        {/* Trending Anime */}
        <AnimeMediaCarousel
          contentType="trending"
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
        />

        {/* Currently Airing */}
        <AnimeMediaCarousel
          contentType="airing"
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
        />

        {/* Popular Anime */}
        <AnimeMediaCarousel
          contentType="popular"
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
        />

        {/* Top Rated Anime */}
        <AnimeMediaCarousel
          contentType="topRated"
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
        />

        {/* Upcoming Anime */}
        <AnimeMediaCarousel
          contentType="upcoming"
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
        />

        {/* All-Time Popular */}
        <AnimeMediaCarousel
          contentType="allTimePopular"
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
        />
      </>
    );
  };

  // Render Editor Picks content
  const renderEditorPicksContent = () => {
    return (
      <>
        <MediaCarousel
          content={{ type: "editorPicks" }}
          isTVShow={false}
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          moreContent
        />
        <MediaCarousel
          content={{ type: "editorPicks" }}
          isTVShow
          carouselRefs={carouselRefs}
          onShowDetails={handleShowDetails}
          moreContent
        />
      </>
    );
  };

  return (
    <div className="relative min-h-screen">
      <DiscoverNavigation
        selectedCategory={selectedCategory}
        onCategoryChange={handleCategoryChange}
      />

      <WideContainer ultraWide classNames="!px-0">
        {/* Only the active tab is mounted — switching tabs re-mounts its
            rails, which then serve instantly from the in-memory TMDB cache */}
        {isMoviesTab && renderMoviesContent()}
        {isTVShowsTab && renderTVShowsContent()}
        {isAnimeTab && renderAnimeContent()}
        {isEditorPicksTab && renderEditorPicksContent()}
      </WideContainer>

      {/* View All Button */}
      <div
        className={classNames(
          "flex justify-center mt-8 mb-12",
          isMoviesTab ? "block" : "hidden",
        )}
      >
        <Button theme="purple" onClick={() => navigate("/discover/all")}>
          {t("discover.viewLists")}
        </Button>
      </div>

      <ScrollToTopButton />

      {/* DetailsModal is now managed by overlayStack */}
    </div>
  );
}

export default DiscoverContent;
