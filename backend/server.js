const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const app = express();
const port = Number(process.env.PORT || 8082);
const jwtSecret = process.env.JWT_SECRET || 'change-this-secret-before-production';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
app.use(express.json({ limit: '2mb' }));

function findFile(root, filename) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(fullPath, filename);
      if (found) return found;
    } else if (entry.name === filename) return fullPath;
  }
  return null;
}

function prepareFrontend() {
  const archive = path.resolve(__dirname, '../skmurthy-money-vps.zip');
  const extractionRoot = '/tmp/money-tracker-frontend';
  if (!fs.existsSync(extractionRoot)) {
    fs.mkdirSync(extractionRoot, { recursive: true });
    execFileSync('unzip', ['-q', archive, '-d', extractionRoot]);
  }
  const indexPath = findFile(extractionRoot, 'index.html');
  if (!indexPath) throw new Error('Money Tracker index.html was not found');
  return { root: path.dirname(indexPath), html: fs.readFileSync(indexPath, 'utf8') };
}

const frontend = prepareFrontend();
const authScript = `<style>.mt-auth{position:fixed;inset:0;z-index:2147483647;background:#f5f7fb;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif}.mt-auth-box{width:min(92vw,390px);background:#fff;border-radius:16px;padding:28px;box-shadow:0 12px 40px #0002}.mt-auth-box h2{margin:0 0 8px}.mt-auth-box p{color:#667085;margin:0 0 18px}.mt-auth-box input{display:block;width:100%;box-sizing:border-box;padding:12px;margin:10px 0;border:1px solid #d0d5dd;border-radius:8px}.mt-auth-box button{width:100%;padding:12px;margin-top:10px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer}.mt-auth-box button.secondary{background:#eef2ff;color:#1d4ed8}.mt-auth-msg{min-height:22px;color:#b42318;margin-top:12px;font-size:14px}</style><script>(function(){const API='/api';let token=localStorage.getItem('mt_auth_token');let box;function headers(){return {'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})}}function show(){if(box)return;box=document.createElement('div');box.className='mt-auth';box.innerHTML='<div class="mt-auth-box"><h2>Money Tracker</h2><p>Sign in to sync your transactions across devices.</p><input id="mt-email" type="email" placeholder="Email address" autocomplete="email"><input id="mt-password" type="password" placeholder="Password" autocomplete="current-password"><button id="mt-login">Sign in</button><button id="mt-register" class="secondary">Create account</button><div id="mt-msg" class="mt-auth-msg"></div></div>';document.body.appendChild(box);document.getElementById('mt-login').onclick=()=>auth('/api/auth/login');document.getElementById('mt-register').onclick=()=>auth('/api/auth/register')}async function auth(url){const email=document.getElementById('mt-email').value.trim();const password=document.getElementById('mt-password').value;const msg=document.getElementById('mt-msg');msg.textContent='';if(!email||password.length<8){msg.textContent='Enter an email and a password of at least 8 characters.';return}try{const r=await fetch(url,{method:'POST',headers:headers(),body:JSON.stringify({email,password})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Authentication failed');token=d.token;localStorage.setItem('mt_auth_token',token);if(window.S&&Array.isArray(window.S.txns)&&url.endsWith('register')&&window.S.txns.length){await fetch(API+'/transactions/sync',{method:'PUT',headers:headers(),body:JSON.stringify({transactions:window.S.txns})})}await load();box.remove();box=null}catch(e){msg.textContent=e.message}}async function load(){const r=await fetch(API+'/transactions',{headers:headers()});if(!r.ok)throw new Error('Could not load transactions');const remote=await r.json();if(window.S&&Array.isArray(window.S.txns)){window.S.txns=remote;if(typeof window.render==='function')window.render()}}async function sync(){if(!token||!window.S||!Array.isArray(window.S.txns))return;await fetch(API+'/transactions/sync',{method:'PUT',headers:headers(),body:JSON.stringify({transactions:window.S.txns})})}const original=window.persist;if(typeof original==='function'){window.persist=function(){const result=original.apply(this,arguments);sync().catch(console.error);return result}}window.mtAuth={logout:function(){localStorage.removeItem('mt_auth_token');location.reload()}};(async function(){if(token){try{const r=await fetch(API+'/auth/me',{headers:headers()});if(r.ok){await load();return}localStorage.removeItem('mt_auth_token');token=null}catch(e){}}show()})()})();</script>`;

async function initializeDatabase() {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await pool.query(`CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, user_id UUID REFERENCES users(id) ON DELETE CASCADE, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE CASCADE`);
      return;
    } catch (error) {
      if (attempt === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

function userFromRequest(request) {
  const value = request.headers.authorization || '';
  if (!value.startsWith('Bearer ')) return null;
  try { return jwt.verify(value.slice(7), jwtSecret); } catch (_error) { return null; }
}
function requireUser(request, response) {
  const user = userFromRequest(request);
  if (!user) { response.status(401).json({ error: 'Please sign in' }); return null; }
  return user;
}
function validTransaction(value) { return value && typeof value === 'object' && value.id !== undefined && value.id !== null; }

app.get('/api/health', async (_request, response) => { try { await pool.query('SELECT 1'); response.json({ ok: true, database: 'connected' }); } catch (_error) { response.status(503).json({ ok: false, database: 'unavailable' }); } });
app.post('/api/auth/register', async (request, response) => { const email=String(request.body.email||'').trim().toLowerCase(); const password=String(request.body.password||''); if(!email||password.length<8)return response.status(400).json({error:'Use a valid email and a password of at least 8 characters'}); try{const hash=await bcrypt.hash(password,12);const result=await pool.query('INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id,email',[email,hash]);const user=result.rows[0];const token=jwt.sign({id:user.id,email:user.email},jwtSecret,{expiresIn:'30d'});await pool.query('UPDATE transactions SET user_id=$1 WHERE user_id IS NULL',[user.id]);response.status(201).json({token,user:{id:user.id,email:user.email}})}catch(e){if(e.code==='23505')return response.status(409).json({error:'An account with that email already exists'});response.status(500).json({error:'Could not create account'})}});
app.post('/api/auth/login', async (request, response) => { const email=String(request.body.email||'').trim().toLowerCase(); const password=String(request.body.password||''); try{const result=await pool.query('SELECT id,email,password_hash FROM users WHERE email=$1',[email]);const user=result.rows[0];if(!user||!(await bcrypt.compare(password,user.password_hash)))return response.status(401).json({error:'Email or password is incorrect'});const token=jwt.sign({id:user.id,email:user.email},jwtSecret,{expiresIn:'30d'});response.json({token,user:{id:user.id,email:user.email}})}catch(_error){response.status(500).json({error:'Could not sign in'})}});
app.get('/api/auth/me',(request,response)=>{const user=userFromRequest(request);if(!user)return response.status(401).json({error:'Please sign in'});response.json({user:{id:user.id,email:user.email}})});
app.get('/api/transactions',async(request,response)=>{const user=requireUser(request,response);if(!user)return;try{const result=await pool.query('SELECT data FROM transactions WHERE user_id=$1 ORDER BY updated_at DESC',[user.id]);response.json(result.rows.map(row=>row.data))}catch(_error){response.status(500).json({error:'Could not load transactions'})}});
app.put('/api/transactions/sync',async(request,response)=>{const user=requireUser(request,response);if(!user)return;const transactions=Array.isArray(request.body.transactions)?request.body.transactions:[];const client=await pool.connect();try{await client.query('BEGIN');await client.query('DELETE FROM transactions WHERE user_id=$1',[user.id]);for(const transaction of transactions){if(validTransaction(transaction))await client.query('INSERT INTO transactions(id,user_id,data) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET user_id=EXCLUDED.user_id,data=EXCLUDED.data,updated_at=NOW()',[String(transaction.id),user.id,transaction])}await client.query('COMMIT');response.json({ok:true,count:transactions.length})}catch(_error){await client.query('ROLLBACK');response.status(500).json({error:'Could not sync transactions'})}finally{client.release()}});
app.post('/api/transactions',async(request,response)=>{const user=requireUser(request,response);if(!user)return;const transaction=request.body;if(!validTransaction(transaction))return response.status(400).json({error:'A transaction id is required'});try{await pool.query('INSERT INTO transactions(id,user_id,data) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET user_id=EXCLUDED.user_id,data=EXCLUDED.data,updated_at=NOW()',[String(transaction.id),user.id,transaction]);response.status(201).json(transaction)}catch(_error){response.status(500).json({error:'Could not save transaction'})}});
app.delete('/api/transactions/:id',async(request,response)=>{const user=requireUser(request,response);if(!user)return;try{await pool.query('DELETE FROM transactions WHERE id=$1 AND user_id=$2',[String(request.params.id),user.id]);response.status(204).end()}catch(_error){response.status(500).json({error:'Could not delete transaction'})}});
app.get('/',(_request,response)=>response.type('html').send(frontend.html.replace('</body>',authScript+'</body>')));
app.use(express.static(frontend.root));
app.use((_request,response)=>response.status(404).json({error:'Not found'}));
initializeDatabase().then(()=>app.listen(port,'0.0.0.0',()=>console.log(`Money Tracker authenticated app listening on ${port}`))).catch(error=>{console.error(error);process.exit(1)});
