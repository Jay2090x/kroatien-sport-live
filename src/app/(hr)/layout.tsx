import { RootShell, rootMetadata, rootViewport } from "@/components/root-shell";

export const metadata = rootMetadata("hr");
export const viewport = rootViewport;

export default function HrLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <RootShell lang="hr">{children}</RootShell>;
}
