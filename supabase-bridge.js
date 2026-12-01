// Ponte de Autenticação e Sincronização Bilateral em Tempo Real — Anotaí Personal <-> Supabase
window.AnotaiCloud = (function () {
  const DEFAULT_URL = 'https://ctkqpjooexjfdtgezvkw.supabase.co';
  const DEFAULT_KEY = 'sb_publishable_yZtDqzE-7Z-Z7GUsIWiwvw_KsISnL6q';

  let client = null;
  let currentUser = null;
  let currentProfile = null;
  let realtimeChannel = null;

  function getConfig() {
    return {
      url: localStorage.getItem('anotai_sb_url') || DEFAULT_URL,
      key: localStorage.getItem('anotai_sb_key') || DEFAULT_KEY
    };
  }

  function init() {
    if (!window.supabase || !window.supabase.createClient) {
      console.warn('SDK do Supabase não carregado.');
      return null;
    }
    const cfg = getConfig();
    client = window.supabase.createClient(cfg.url, cfg.key);
    return client;
  }

  async function getSession() {
    if (!client) init();
    if (!client) return null;
    const { data, error } = await client.auth.getSession();
    if (error || !data.session) {
      currentUser = null;
      currentProfile = null;
      return null;
    }
    currentUser = data.session.user;
    await fetchOrCreateProfile();
    return { user: currentUser, profile: currentProfile };
  }

  async function fetchOrCreateProfile() {
    if (!client || !currentUser) return null;
    const { data } = await client
      .from('profiles')
      .select('*')
      .eq('id', currentUser.id)
      .maybeSingle();

    if (data) {
      currentProfile = data;
      return data;
    }

    const fallbackCode = 'PERS-' + currentUser.id.replace(/-/g, '').slice(0, 6).toUpperCase();
    const meta = currentUser.user_metadata || {};
    const { data: inserted, error: insErr } = await client
      .from('profiles')
      .upsert({
        id: currentUser.id,
        role: 'personal',
        full_name: meta.full_name || currentUser.email.split('@')[0],
        phone: meta.phone || '',
        invite_code: fallbackCode
      })
      .select()
      .single();

    if (!insErr && inserted) {
      currentProfile = inserted;
    }
    return currentProfile;
  }

  async function signUpPersonal(fullName, email, phone, password) {
    if (!client) init();
    const { data, error } = await client.auth.signUp({
      email: email,
      password: password,
      options: {
        data: {
          role: 'personal',
          full_name: fullName,
          phone: phone
        }
      }
    });
    if (error) throw error;
    if (data.session && data.user) {
      currentUser = data.user;
      await fetchOrCreateProfile();
    }
    return { data, profile: currentProfile };
  }

  async function signInPersonal(email, password) {
    if (!client) init();
    const { data, error } = await client.auth.signInWithPassword({
      email: email,
      password: password
    });
    if (error) throw error;
    currentUser = data.user;
    await fetchOrCreateProfile();
    return { user: currentUser, profile: currentProfile };
  }

  async function signOut() {
    if (realtimeChannel && client) {
      client.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
    if (!client) return;
    await client.auth.signOut();
    currentUser = null;
    currentProfile = null;
  }

  function subscribeRealtime(onChangeCallback) {
    if (!client || !currentUser) return;
    if (realtimeChannel) {
      client.removeChannel(realtimeChannel);
    }
    realtimeChannel = client
      .channel('anotai-personal-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workout_logs' }, () => onChangeCallback && onChangeCallback())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'measurements' }, () => onChangeCallback && onChangeCallback())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'coach_links' }, () => onChangeCallback && onChangeCallback())
      .subscribe();
  }

  async function pullCloudWorkspace() {
    if (!client || !currentUser) return null;

    const [linksRes, logsRes, bioRes, agendaRes, chargesRes] = await Promise.all([
      client
        .from('coach_links')
        .select('*, athlete:profiles!coach_links_athlete_id_fkey(id, full_name, phone), anamnesis:private_anamnesis(*), templates:workout_templates(*)')
        .eq('personal_id', currentUser.id),
      client
        .from('workout_logs')
        .select('*')
        .order('logged_at', { ascending: false })
        .limit(60),
      client
        .from('measurements')
        .select('*')
        .order('measured_at', { ascending: true }),
      client
        .from('agenda_events')
        .select('*')
        .eq('personal_id', currentUser.id)
        .order('event_time', { ascending: true }),
      client
        .from('financial_charges')
        .select('*')
        .eq('personal_id', currentUser.id)
        .order('due_date', { ascending: false })
    ]);

    return {
      links: linksRes.data || [],
      logs: logsRes.data || [],
      measurements: bioRes.data || [],
      agenda: agendaRes.data || [],
      charges: chargesRes.data || []
    };
  }

  function isUuid(str) {
    return typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str);
  }

  async function dispatchCloudOperation(op) {
    if (!client || !currentUser || !op || !op.type) return;

    if (op.type === 'resolve_review') {
      if (!isUuid(op.reviewLogId)) return;
      const status = op.mode === 'update_future' ? 'accepted_future' : 'accepted_day';
      await client.from('workout_logs').update({ review_status: status }).eq('id', op.reviewLogId);
      if (op.mode === 'update_future' && isUuid(op.templateId) && op.exercises) {
        await client.from('workout_templates').update({ exercises: op.exercises, updated_at: new Date().toISOString() }).eq('id', op.templateId);
      }
    } else if (op.type === 'save_template') {
      if (!isUuid(op.linkId)) return;
      if (isUuid(op.templateId)) {
        await client.from('workout_templates').update({ title: op.title, exercises: op.exercises, updated_at: new Date().toISOString() }).eq('id', op.templateId);
      } else if (isUuid(op.athleteId)) {
        await client.from('workout_templates').insert({ link_id: op.linkId, athlete_id: op.athleteId, title: op.title, exercises: op.exercises });
      }
    } else if (op.type === 'save_cardio') {
      if (!isUuid(op.linkId) || !isUuid(op.athleteId)) return;
      await client.from('workout_logs').insert({
        link_id: op.linkId,
        athlete_id: op.athleteId,
        origin: op.origin === 'Aluno / Tá Pago' ? 'athlete_tapago' : 'personal',
        workout_type: 'cardio',
        payload: op.payload,
        has_changes: false,
        review_status: 'none'
      });
    } else if (op.type === 'save_measurement') {
      if (!isUuid(op.linkId) || !isUuid(op.athleteId)) return;
      await client.from('measurements').insert({
        link_id: op.linkId,
        athlete_id: op.athleteId,
        origin: op.origin === 'Aluno / Tá Pago' ? 'athlete_tapago' : 'personal',
        weight_kg: op.weightKg,
        muscle_kg: op.muscleKg,
        body_fat_pct: op.bodyFatPct,
        visceral_fat: op.visceralFat,
        body_water_pct: op.bodyWaterPct,
        notes: op.notes || ''
      });
    } else if (op.type === 'update_link_config') {
      if (!isUuid(op.linkId)) return;
      await client.from('coach_links').update(op.fields).eq('id', op.linkId);
    } else if (op.type === 'save_anamnesis') {
      if (!isUuid(op.linkId)) return;
      await client.from('private_anamnesis').upsert({
        link_id: op.linkId,
        injuries: op.injuries || '',
        restrictions: op.restrictions || '',
        availability: op.availability || '',
        clinical_notes: op.clinicalNotes || '',
        updated_at: new Date().toISOString()
      });
    } else if (op.type === 'upsert_agenda') {
      if (!isUuid(op.linkId)) return;
      const row = {
        personal_id: currentUser.id,
        link_id: op.linkId,
        event_date: op.eventDate || new Date().toISOString().slice(0, 10),
        event_time: op.eventTime,
        title: op.title,
        status: op.status,
        billing_ready: !!op.billingReady
      };
      if (isUuid(op.id)) row.id = op.id;
      await client.from('agenda_events').upsert(row);
    } else if (op.type === 'upsert_charge') {
      if (!isUuid(op.linkId)) return;
      const row = {
        personal_id: currentUser.id,
        link_id: op.linkId,
        description: op.description,
        amount: op.amount,
        due_date: op.dueDateISO || new Date().toISOString().slice(0, 10),
        due_month: op.dueMonth,
        paid_month: op.paidMonth || null,
        status: op.status,
        category: op.category,
        payment_method: op.paymentMethod,
        payment_link: op.paymentLink,
        reminders_sent: op.remindersSent || 0
      };
      if (isUuid(op.id)) row.id = op.id;
      await client.from('financial_charges').upsert(row);
    }
  }

  return {
    init,
    getSession,
    signUpPersonal,
    signInPersonal,
    signOut,
    subscribeRealtime,
    pullCloudWorkspace,
    dispatchCloudOperation,
    getUser: () => currentUser,
    getProfile: () => currentProfile
  };
})();
