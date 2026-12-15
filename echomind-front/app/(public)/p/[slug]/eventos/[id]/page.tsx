import { PublicEventDetail } from "../../../../components/public-event-detail";

export default async function PublicEventPage({ params }: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  return <PublicEventDetail publicSlug={slug} eventId={id} />;
}
