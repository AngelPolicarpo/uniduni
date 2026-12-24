import type { ReactNode } from "react";
import type { AvatarColor } from "../../domain/types";
import { varDoToken } from "../../ipc/cores";

interface ProfileHeaderProps {
  color: AvatarColor;
  rgb?: string;
  children: ReactNode;
}

export function ProfileHeader({ color, rgb, children }: ProfileHeaderProps) {
  const tint = rgb ?? varDoToken(color);
  return (
    <div
      className="flex items-center gap-3 rounded-xl border border-border-subtle bg-surface-sidebar bg-origin-border p-3"
      style={{
        backgroundImage: `linear-gradient(110deg, color-mix(in srgb, ${tint} 22%, transparent), transparent 85%)`,
      }}
    >
      {children}
    </div>
  );
}
