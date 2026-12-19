import { AppEntry } from "@/components/AppEntry";

export default async function UserChatLinkPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  return <AppEntry targetUsername={decodeURIComponent(username)} />;
}
