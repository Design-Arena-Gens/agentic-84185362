import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Appointments & CRM',
  description: 'Book appointments and manage contacts in one place.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
