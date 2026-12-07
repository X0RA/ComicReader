"use client";
import { LibraryHeader } from "./library-header";
import BackupPanel from "./backup-panel";
export default function BackupPage({ token }: { token?: string }) {
  return <main className="mx-auto flex min-h-dvh w-full max-w-[1040px] flex-col gap-6 px-4 pt-3 pb-16 sm:gap-8 sm:px-6 sm:pt-7">
    <LibraryHeader section="backup" showOfflineStatus={false} />
    <h1 className="text-[32px] font-semibold tracking-tight">Backup &amp; transfer</h1>
    <BackupPanel linkToken={token} />
  </main>;
}
