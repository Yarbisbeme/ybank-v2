import { getSupabaseBrowserClient } from '@/shared/supabase/browser'

export const storageService = {
  async uploadAvatar(file: File, userId: string): Promise<string> {
    const supabase = getSupabaseBrowserClient()

    const fileExt = file.name.split('.').pop()
    const fileName = `${userId}-${Date.now()}.${fileExt}`
    const filePath = `${userId}/${fileName}`

    const { error } = await supabase.storage
      .from('avatars')
      // Each upload gets a new file name, so browsers and the CDN may keep it for a year
      // instead of asking Storage again on every visit (free egress quota, 2026-12-07).
      .upload(filePath, file, { upsert: true, cacheControl: '31536000' })

    if (error) throw new Error(error.message)

    const { data } = supabase.storage
      .from('avatars')
      .getPublicUrl(filePath)

    return data.publicUrl
  }
}