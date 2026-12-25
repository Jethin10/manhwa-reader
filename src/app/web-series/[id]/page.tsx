import Link from "next/link";
import { notFound } from "next/navigation";
import { getShow } from "@/lib/web-series";
import { MovieRetry } from "@/components/MovieRetry";
import { ShowPlayer } from "@/components/ShowPlayer";
import { Poster } from "@/components/TitleCard";
import { Synopsis } from "@/components/Synopsis";

export const metadata = { title: "Web Series" };
export default async function ShowPage({
  params,
}: PageProps<"/web-series/[id]">) {
  const { id } = await params;
  const data = await getShow(id).catch(() => undefined);
  if (data === null) notFound();
  if (!data)
    return (
      <div className="gutter py-12" role="alert">
        Couldn’t load this series. <MovieRetry />
      </div>
    );
  const { title: show, episodes } = data;
  return (
    <div className="gutter mx-auto max-w-5xl space-y-6 py-6">
      <Link href="/web-series" className="t-callout text-accent">
        ‹ Web Series
      </Link>
      <div className="flex items-start gap-5">
        <div className="w-24 shrink-0 sm:w-40">
          <Poster title={show.title} cover={show.poster} direct />
        </div>
        <div className="min-w-0 space-y-3">
          <h1 className="t-large">{show.title}</h1>
          <p className="t-footnote text-secondary">
            {[
              show.year,
              ...show.genres.slice(0, 3),
              show.rating && `★ ${show.rating}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <Synopsis text={show.description} />
        </div>
      </div>
      <ShowPlayer key={id} show={show} episodes={episodes} />
    </div>
  );
}
