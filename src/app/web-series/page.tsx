import Link from "next/link";
import { listShows } from "@/lib/web-series";
import { ShowCard } from "@/components/ShowShelf";
import { SearchBox } from "@/components/SearchBox";
import { MovieRetry } from "@/components/MovieRetry";
import { ShowHistory } from "@/components/ShowPlayer";

export const metadata = { title: "Web Series" };
export default async function WebSeries({
  searchParams,
}: PageProps<"/web-series">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const page = q
    ? 1
    : Math.min(10000, Math.max(1, Math.floor(Number(sp.page) || 1)));
  const items = await listShows(q, page).catch(() => null);
  return (
    <div className="mx-auto max-w-[2560px] space-y-6 py-6">
      <div className="gutter space-y-4">
        <h1 className="t-large">Web Series</h1>
        <SearchBox large section="web-series" key={q} initial={q} />
      </div>
      {!q && page === 1 && <ShowHistory />}
      <div className="gutter space-y-5">
        <h2 className="t-title2">{q ? `Results for “${q}”` : "Popular"}</h2>
        {!items ? (
          <div role="alert">
            Couldn’t load web series. <MovieRetry />
          </div>
        ) : items.length ? (
          <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
            {items.map((show) => (
              <ShowCard key={show.id} show={show} />
            ))}
          </div>
        ) : (
          <p>No web series found.</p>
        )}
        <div className="flex justify-center gap-3">
          {q && (
            <Link className="btn btn-gray" href="/web-series">
              Browse popular
            </Link>
          )}
          {page > 1 && (
            <Link
              className="btn btn-gray"
              href={`/web-series?page=${page - 1}`}
            >
              Previous
            </Link>
          )}
          {!q && !!items?.length && page < 10000 && (
            <Link
              className="btn btn-gray"
              href={`/web-series?page=${page + 1}`}
            >
              Next
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
