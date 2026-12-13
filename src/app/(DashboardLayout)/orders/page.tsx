'use client';
import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { shopDay } from '@/lib/shop-day';
import type { orders } from '@/lib/shop';

type Item = Awaited<ReturnType<typeof orders>>[number];
type Advertiser = { id: string; name: string; contact_email: string };
const money = (n: number) =>
  new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(n / 100);
const total = (r: Item) => money(r.order.lines.reduce((a, l) => a + l.price, 0));
const ready = (r: Item) => r.files.length === new Set(r.order.placements.map((p) => p.size)).size;
function label(r: Item) {
  if (r.report.status === 'CANCELLED') return 'Cancelled';
  if (r.request) return 'Request pending';
  if (r.report.status !== 'REVIEW') return r.report.status;
  return r.campaignId
    ? 'Awaiting approval'
    : !ready(r)
      ? 'Awaiting banners'
      : r.conflict
        ? 'Check dates'
        : 'Ready to create';
}
async function request(path: string, body?: object) {
  const res = await fetch(
    '/api/admin/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.error || 'Unable to load orders. Check your session.');
  return data;
}
export default function Orders() {
  const [rows, setRows] = useState<Item[]>([]),
    [advertisers, setAdvertisers] = useState<Advertiser[]>([]);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(true),
    [search, setSearch] = useState('');
  const [selected, select] = useState<Item | null>(null),
    [revision, refresh] = useState(0);
  const [start, date] = useState(''),
    [name, rename] = useState(''),
    [advertiserId, assign] = useState('');
  const [notice, notify] = useState('');
  useEffect(() => {
    let current = true;
    Promise.all([request('shop'), request('advertisers')])
      .then(([a, b]) => {
        if (current) {
          setRows(a.items);
          setAdvertisers(b.items);
          setError('');
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [revision]);
  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    target?.scrollIntoView({ block: 'center' });
  }, [rows]);
  function review(r: Item) {
    select(r);
    setError('');
    notify('');
    rename(r.order.name);
    date([shopDay(), r.report.start || r.order.start].sort()[1]);
    assign(advertisers.find((a) => a.contact_email === r.order.email)?.id || '');
  }
  async function act(action: string) {
    if (!selected) return;
    if (
      action === 'cancel' &&
      !window.confirm(
        'Stop delivery and release this booking? Any refund must be handled separately in the shop.',
      )
    )
      return;
    if (
      ['approve', 'resume'].includes(action) &&
      !window.confirm('Approve all banners and enable delivery from ' + start + '?')
    )
      return;
    setBusy(true);
    setError('');
    try {
      await request('shop', {
        id: selected.id,
        action,
        ...(['create', 'resume', 'approve'].includes(action) ? { start, advertiserId, name } : {}),
      });
      notify(
        action === 'create'
          ? 'Paused campaign created. Review and approve it to enable delivery.'
          : action === 'replay'
            ? 'Status queued for delivery.'
            : 'Order updated.',
      );
      select(null);
      refresh((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  const filtered = rows.filter((r) =>
    [r.order.name, r.order.company, r.order.orderNumber, r.order.email, label(r)]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const r = selected,
    o = r?.order;
  return (
    <Stack spacing={2.5}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Box>
          <Typography variant="h4">Advertising orders</Typography>
          <Typography color="text.secondary">Paid bookings from ONE. Digital</Typography>
        </Box>
        <Button
          disabled={busy}
          onClick={() => {
            setBusy(true);
            refresh((n) => n + 1);
          }}
        >
          Refresh
        </Button>
      </Stack>
      <TextField
        size="small"
        label="Search orders, customers or status"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {busy && <LinearProgress />}
      {error && !r && <Alert severity="error">{error}</Alert>}
      {notice && <Alert severity="success">{notice}</Alert>}
      {!busy && !filtered.length && !error && (
        <Card sx={{ p: 4 }}>
          {search ? 'No matching orders.' : 'Paid advertising orders will appear here for review.'}
        </Card>
      )}
      {filtered.map((row) => (
        <Card
          id={row.id}
          key={row.id}
          variant="outlined"
          sx={{ p: 2.5, scrollMarginTop: 100, '&:target': { borderColor: 'primary.main' } }}
        >
          <Stack direction={{ xs: 'column', md: 'row' }} gap={2} alignItems={{ md: 'center' }}>
            <Box sx={{ flex: 1, overflowWrap: 'anywhere' }}>
              <Typography variant="overline">
                {row.order.orderNumber} · {row.order.company || row.order.email}
              </Typography>
              <Typography variant="h6">{row.order.name}</Typography>
              <Typography color="text.secondary">
                {row.names.join(', ')} · {row.order.days} days · {total(row)}
              </Typography>
            </Box>
            <Chip
              label={label(row)}
              color={
                row.request || row.conflict ? 'warning' : row.report.status === 'LIVE' ? 'success' : 'default'
              }
            />
            <Button variant="outlined" disabled={busy} onClick={() => review(row)}>
              Review order
            </Button>
          </Stack>
        </Card>
      ))}
      {r && o && (
        <Dialog open fullWidth maxWidth="sm" onClose={() => !busy && select(null)}>
          <DialogTitle>
            {o.name} · {total(r)}
          </DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
              {error && <Alert severity="error">{error}</Alert>}
              {r.conflict && !r.cancelled && (
                <Alert severity="warning">
                  The original hold expired. Confirm replacement dates before creating a campaign.
                </Alert>
              )}
              {r.request && (
                <Alert severity="warning">
                  {r.request} · Review in ONE. Digital. Cancellation here does not refund payment.
                </Alert>
              )}
              <Typography>
                {o.orderNumber} · {o.company} {o.email}
                <br />
                Requested {o.start} · {o.days} days
                <br />
                {r.names.map((n, i) => n + ' (' + o.placements[i].size + ')').join(', ')}
              </Typography>
              {o.lines.map((l, i) => (
                <Stack key={i} direction="row" justifyContent="space-between">
                  <span>{l.name}</span>
                  <strong>{money(l.price)}</strong>
                </Stack>
              ))}
              <Typography>
                {o.designPurchased ? 'Design purchased' : 'Customer supplied'} · {o.destination}
              </Typography>
              {o.instructions && <Typography sx={{ whiteSpace: 'pre-wrap' }}>{o.instructions}</Typography>}
              <Divider />
              {r.files.map((f) => (
                <Box key={f.id}>
                  <Typography variant="caption">{f.size}</Typography>
                  <Box
                    component="img"
                    src={'/api/assets/' + f.id}
                    alt={o.name}
                    sx={{ display: 'block', maxWidth: '100%', maxHeight: 280, mx: 'auto' }}
                  />
                </Box>
              ))}
              {!ready(r) && !r.cancelled && (
                <Alert severity="info">
                  Waiting for{' '}
                  {o.placements
                    .filter((p) => !r.files.some((f) => f.size === p.size))
                    .map((p) => p.size)
                    .join(', ')}{' '}
                  from the shop.
                </Alert>
              )}
              {r.campaignId && (
                <Typography>
                  Campaign {r.campaignId}
                  <br />
                  {r.report.status} · {r.report.start} – {r.report.end} · {r.report.remaining} days remaining
                </Typography>
              )}
              {!r.campaignId && !r.cancelled && (
                <>
                  <TextField label="Campaign name" value={name} onChange={(e) => rename(e.target.value)} />
                  <TextField
                    select
                    label="Advertiser"
                    value={advertiserId}
                    onChange={(e) => assign(e.target.value)}
                  >
                    <MenuItem value="">Create advertiser from order</MenuItem>
                    {advertisers.map((a) => (
                      <MenuItem key={a.id} value={a.id}>
                        {a.name}
                      </MenuItem>
                    ))}
                  </TextField>
                </>
              )}
              {['REVIEW', 'PAUSED'].includes(r.report.status) && (
                <TextField
                  type="date"
                  label="Confirmed start date"
                  value={start}
                  onChange={(e) => date(e.target.value)}
                />
              )}
              <Button disabled={busy} onClick={() => act('replay')}>
                {r.attempts >= 8 ? 'Delivery failed · Retry' : 'Resend status to shop'}
              </Button>
            </Stack>
          </DialogContent>
          <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
            <Button disabled={busy} onClick={() => select(null)}>
              Close
            </Button>
            {!r.cancelled && r.report.status !== 'COMPLETED' && (
              <>
                <Button disabled={busy} color="error" onClick={() => act('cancel')}>
                  Cancel booking
                </Button>
                {['LIVE', 'SCHEDULED'].includes(r.report.status) ? (
                  <Button disabled={busy} onClick={() => act('pause')}>
                    Pause
                  </Button>
                ) : (
                  <Button
                    variant="contained"
                    disabled={busy || !ready(r) || !!r.request || !start || !name.trim()}
                    onClick={() =>
                      act(!r.campaignId ? 'create' : r.report.status === 'PAUSED' ? 'resume' : 'approve')
                    }
                  >
                    {!r.campaignId
                      ? 'Create campaign'
                      : r.report.status === 'PAUSED'
                        ? 'Resume'
                        : 'Approve and launch'}
                  </Button>
                )}
              </>
            )}
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}
