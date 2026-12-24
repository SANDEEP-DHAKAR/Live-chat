import type { Metadata } from "next";
import { AppEntry } from "@/components/AppEntry";

type Props = { params: Promise<{ username: string }> };

async function readUsername(params: Props["params"]): Promise<string> {
  const { username } = await params;
  try {
    return decodeURIComponent(username);
  } catch {
    return username;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const username = await readUsername(params);
  return {
    title: `Message @${username} on Kavach`,
    description: "Send a private message. No phone number needed.",
  };
}

export default async function UserChatLinkPage({ params }: Props) {
  return <AppEntry targetUsername={await readUsername(params)} />;
}
