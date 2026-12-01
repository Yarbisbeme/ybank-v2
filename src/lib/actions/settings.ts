'use server'

import { failure } from '@/i18n/action-errors';
import { errorRef } from '@/shared/i18n/errors';

import { createSupabaseClient } from '../supabase/createServerClient';

export async function updatePreferences(formData: { password?: string; currency?: string }) {
  const supabase = await createSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return failure(errorRef('auth.unauthorized'));

  // 1. Actualizar Contraseña (Solo si el usuario escribió algo)
  if (formData.password && formData.password.trim() !== '') {
    if (formData.password.length < 6) {
      return failure(errorRef('validation.passwordMin'));
    }
    const { error: pwdError } = await supabase.auth.updateUser({
      password: formData.password
    });
    if (pwdError) return failure(errorRef('auth.password_failed', { message: pwdError.message }));
  }

  // 2. Actualizar Moneda (Solo si se seleccionó)
  if (formData.currency) {
    const { error: profileError } = await supabase
      .from('profiles')
      .update({ currency_preference: formData.currency, updated_at: new Date().toISOString() })
      .eq('id', user.id);
      
    if (profileError) return failure(errorRef('action.profileFailed', { message: profileError.message }));
  }

  return { success: true as const };
}