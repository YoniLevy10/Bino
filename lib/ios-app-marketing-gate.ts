import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { isBinoIosUserAgent } from '@/lib/native-shell'

/** Marketing pages stay on the public website. The iOS shell opens the product. */
export async function redirectIosAppAwayFromMarketing(): Promise<void> {
  const userAgent = (await headers()).get('user-agent')
  if (isBinoIosUserAgent(userAgent)) {
    redirect('/dashboard')
  }
}
