import { pageTitle } from '@/shared/i18n/page-title'

export const generateMetadata = pageTitle('signIn')

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
