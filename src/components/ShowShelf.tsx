import { connection } from "next/server";
import { listShows } from "@/lib/web-series";
import type { Movie } from "@/lib/movie-types";
import { Shelf, ShelfItem } from "./Shelf";
import { TitleCard } from "./TitleCard";

export function ShowCard({ show }: { show: Movie }) {
  return (
    <TitleCard
      href={`/web-series/${show.id}`}
      title={show.title}
      cover={show.poster}
      direct
      meta={[show.year, show.genres[0]]}
      rating={show.rating}
    />
  );
}

export async function ShowShelf({ q = "" }: { q?: string }) {
  await connection();
  const items = await listShows(q).catch(() => []);
  if (!items.length && !q) return null;
  return (
    <Shelf
      title={q ? "Web Series" : "Popular Web Series"}
      href={q ? `/web-series?q=${encodeURIComponent(q)}` : "/web-series"}
    >
      {items.length ? (
        items.slice(0, 20).map((show) => (
          <ShelfItem key={show.id}>
            <ShowCard show={show} />
          </ShelfItem>
        ))
      ) : (
        <p className="text-secondary">No web series found.</p>
      )}
    </Shelf>
  );
}
