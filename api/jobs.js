// api/jobs.js — Vercel Serverless Function
// The Butchers Recruiter — idibu Job Board Integration
// Handles: POST (receive from idibu), GET (serve to Webflow), DELETE (idibu removal)

import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// Simple token auth for idibu POST requests
const IDIBU_SECRET = process.env.IDIBU_SECRET_TOKEN;

export default async function handler(req, res) {
  // CORS — allow Webflow and idibu to call this
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // ──────────────────────────────────────────
  // GET /api/jobs — Webflow fetches live jobs
  // ──────────────────────────────────────────
  if (req.method === 'GET') {
    const { category, location } = req.query;

    let query = supabase
      .from('jobs')
      .select('*')
      .eq('active', true)
      .or(`expiry_date.is.null,expiry_date.gte.${new Date().toISOString()}`)
      .order('created_at', { ascending: false });

    if (category) query = query.ilike('category', `%${category}%`);
    if (location) query = query.ilike('location', `%${location}%`);

    const { data, error } = await query;

    if (error) {
      console.error('Supabase GET error:', error);
      return res.status(500).json({ error: 'Failed to fetch jobs' });
    }

    return res.status(200).json({ jobs: data, count: data.length });
  }

  // ──────────────────────────────────────────
  // POST /api/jobs — idibu posts a new job
  // ──────────────────────────────────────────
  if (req.method === 'POST') {
    // Verify secret token
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.replace('Bearer ', '').trim();

    if (token !== IDIBU_SECRET) {
      return res.status(401).json({ error: 'Unauthorised' });
    }

    const {
      idibu_id,       // idibu's own job reference ID
      title,
      location,
      salary,
      salary_min,
      salary_max,
      salary_currency,
      job_type,       // full-time, part-time, contract, etc.
      category,       // job category / sector
      description,    // full HTML job description
      apply_url,      // external application URL
      apply_email,    // fallback application email
      expiry_date,    // ISO date string
    } = req.body;

    // Required field validation
    if (!title || !description) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['title', 'description'],
      });
    }

    // Build salary display string
    let salary_display = salary || null;
    if (!salary_display && salary_min && salary_max) {
      const currency = salary_currency || '£';
      salary_display = `${currency}${Number(salary_min).toLocaleString()} – ${currency}${Number(salary_max).toLocaleString()}`;
    }

    // Upsert: if idibu re-posts same job ID, update it
    const { data, error } = await supabase
      .from('jobs')
      .upsert(
        {
          idibu_id: idibu_id || null,
          title,
          location: location || null,
          salary: salary_display,
          job_type: job_type || null,
          category: category || null,
          description,
          apply_url: apply_url || null,
          apply_email: apply_email || null,
          expiry_date: expiry_date || null,
          active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'idibu_id', ignoreDuplicates: false }
      )
      .select()
      .single();

    if (error) {
      console.error('Supabase upsert error:', error);
      return res.status(500).json({ error: 'Failed to save job' });
    }

    return res.status(201).json({
      success: true,
      message: 'Job posted successfully',
      job_id: data.id,
      idibu_id: data.idibu_id,
      job_url: `https://www.thebutchersrecruiter.co.uk/job-board`,
    });
  }

  // ──────────────────────────────────────────
  // DELETE /api/jobs?idibu_id=xxx — idibu removes an expired job
  // ──────────────────────────────────────────
  if (req.method === 'DELETE') {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.replace('Bearer ', '').trim();

    if (token !== IDIBU_SECRET) {
      return res.status(401).json({ error: 'Unauthorised' });
    }

    const { idibu_id, id } = req.query;

    if (!idibu_id && !id) {
      return res.status(400).json({ error: 'Provide idibu_id or id to delete' });
    }

    let query = supabase.from('jobs').update({ active: false });
    if (idibu_id) query = query.eq('idibu_id', idibu_id);
    else query = query.eq('id', id);

    const { error } = await query;

    if (error) {
      console.error('Supabase delete error:', error);
      return res.status(500).json({ error: 'Failed to remove job' });
    }

    return res.status(200).json({ success: true, message: 'Job removed' });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
