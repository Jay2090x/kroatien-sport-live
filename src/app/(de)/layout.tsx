import { RootShell, rootMetadata, rootViewport } from "@/components/root-shell";

export const metadata = rootMetadata("de");
export const viewport = rootViewport;

export default function DeLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <RootShell lang="de">{children}</RootShell>;
}
