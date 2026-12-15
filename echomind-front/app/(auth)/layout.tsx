import { FramedPage } from "@/components/framed-page";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <FramedPage width="narrow">{children}</FramedPage>;
}
