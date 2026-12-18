import { AppFrame } from '@/components/app/app-frame';
import { SnapHomeFab } from '@/components/snap/snap-home-fab';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppFrame>
      {children}
      <SnapHomeFab />
    </AppFrame>
  );
}
