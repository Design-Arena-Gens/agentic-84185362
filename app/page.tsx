"use client";

import { useEffect, useMemo, useState } from 'react';
import { addDays, addMinutes, differenceInCalendarDays, format, isAfter, isBefore, isEqual, isSameDay, isValid, parseISO, setHours, setMinutes, startOfDay } from 'date-fns';
import { loadAllData, saveAppointments, saveContacts, saveTasks } from '@lib/storage';
import type { Appointment, Contact, CrmTask } from '@lib/types';

type TabKey = 'book' | 'appointments' | 'contacts' | 'agent';

const WORK_START_HOUR = 9;
const WORK_END_HOUR = 17; // inclusive end hour boundary for slot generation
const SLOT_MINUTES = 30;

function generateSlotsForDate(date: Date): Date[] {
  const slots: Date[] = [];
  const dayStart = startOfDay(date);
  let current = setMinutes(setHours(dayStart, WORK_START_HOUR), 0);
  const end = setMinutes(setHours(dayStart, WORK_END_HOUR), 0);
  while (isBefore(current, addMinutes(end, SLOT_MINUTES))) {
    slots.push(current);
    current = addMinutes(current, SLOT_MINUTES);
  }
  return slots;
}

function doesOverlap(a: Appointment, b: Appointment): boolean {
  const aStart = parseISO(a.startIso);
  const aEnd = addMinutes(aStart, a.durationMinutes);
  const bStart = parseISO(b.startIso);
  const bEnd = addMinutes(bStart, b.durationMinutes);
  return (
    (isBefore(aStart, bEnd) || isEqual(aStart, bEnd)) &&
    (isBefore(bStart, aEnd) || isEqual(bStart, aEnd))
  );
}

export default function Page() {
  const [active, setActive] = useState<TabKey>('book');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);

  // Booking state
  const [selectedDate, setSelectedDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerEmail, setCustomerEmail] = useState<string>('');
  const [service, setService] = useState<string>('Consultation');
  const [notes, setNotes] = useState<string>('');
  const [message, setMessage] = useState<string>('');

  useEffect(() => {
    const { appointments: appts, contacts: people, tasks: todos } = loadAllData();
    setAppointments(appts);
    setContacts(people);
    setTasks(todos);
  }, []);

  const selectedDateObj = useMemo(() => {
    const d = parseISO(`${selectedDate}T00:00:00.000Z`);
    return isValid(d) ? d : new Date();
  }, [selectedDate]);

  const availableSlots = useMemo(() => {
    const allSlots = generateSlotsForDate(selectedDateObj);
    const taken = appointments.filter(a => isSameDay(parseISO(a.startIso), selectedDateObj));
    const free = allSlots.filter(slot => {
      const potential: Appointment = {
        id: 'temp',
        contactId: 'temp',
        startIso: slot.toISOString(),
        durationMinutes,
        service,
        notes: ''
      };
      return !taken.some(t => doesOverlap(t, potential));
    });
    return free;
  }, [appointments, selectedDateObj, durationMinutes, service]);

  function upsertContactByEmail(name: string, email: string): Contact {
    const existing = contacts.find(c => c.email.toLowerCase() === email.toLowerCase());
    if (existing) {
      if (existing.name !== name && name.trim().length > 0) {
        const updated = contacts.map(c => c.id === existing.id ? { ...c, name } : c);
        setContacts(updated);
        saveContacts(updated);
        return { ...existing, name };
      }
      return existing;
    }
    const created: Contact = {
      id: `c_${Date.now()}`,
      name,
      email,
      phone: ''
    };
    const next = [...contacts, created];
    setContacts(next);
    saveContacts(next);
    return created;
  }

  function handleBook() {
    setMessage('');
    if (!selectedSlot) {
      setMessage('Please select a time slot.');
      return;
    }
    if (!customerName.trim() || !customerEmail.trim()) {
      setMessage('Name and email are required.');
      return;
    }
    const start = new Date(selectedSlot);
    const newAppt: Appointment = {
      id: `a_${Date.now()}`,
      contactId: '',
      startIso: start.toISOString(),
      durationMinutes,
      service,
      notes
    };
    const conflict = appointments.some(a => doesOverlap(a, newAppt));
    if (conflict) {
      setMessage('Selected time conflicts with an existing appointment.');
      return;
    }

    const contact = upsertContactByEmail(customerName.trim(), customerEmail.trim());
    newAppt.contactId = contact.id;

    const nextAppointments = [...appointments, newAppt].sort((a, b) => parseISO(a.startIso).getTime() - parseISO(b.startIso).getTime());
    setAppointments(nextAppointments);
    saveAppointments(nextAppointments);

    // Create a follow-up task automatically
    const followUpDate = addDays(parseISO(newAppt.startIso), 1);
    const task: CrmTask = {
      id: `t_${Date.now()}`,
      contactId: contact.id,
      title: `Follow up after ${service}`,
      dueIso: followUpDate.toISOString(),
      completed: false
    };
    const nextTasks = [...tasks, task];
    setTasks(nextTasks);
    saveTasks(nextTasks);

    setMessage('Appointment booked successfully.');
    setSelectedSlot('');
    setNotes('');
    setActive('appointments');
  }

  function exportAll() {
    const payload = { appointments, contacts, tasks };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crm_backup_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function onImport(evt: React.ChangeEvent<HTMLInputElement>) {
    const file = evt.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const appts = Array.isArray(parsed.appointments) ? parsed.appointments as Appointment[] : [];
        const people = Array.isArray(parsed.contacts) ? parsed.contacts as Contact[] : [];
        const todos = Array.isArray(parsed.tasks) ? parsed.tasks as CrmTask[] : [];
        setAppointments(appts);
        setContacts(people);
        setTasks(todos);
        saveAppointments(appts);
        saveContacts(people);
        saveTasks(todos);
      } catch (e) {
        // ignore
      }
    };
    reader.readAsText(file);
    evt.currentTarget.value = '';
  }

  // Simple agent suggestions
  const suggestions = useMemo(() => {
    const now = new Date();
    const items: { contact: Contact; suggestion: string; action?: () => void }[] = [];
    contacts.forEach(contact => {
      const apptsFor = appointments.filter(a => a.contactId === contact.id).sort((a, b) => parseISO(b.startIso).getTime() - parseISO(a.startIso).getTime());
      const latest = apptsFor[0];
      if (!latest) {
        items.push({
          contact,
          suggestion: 'No history. Introduce your services and offer a discovery call.'
        });
        return;
      }
      const daysSince = Math.max(0, differenceInCalendarDays(now, parseISO(latest.startIso)));
      if (daysSince >= 30) {
        items.push({
          contact,
          suggestion: `It has been ${daysSince} days since last meeting. Suggest booking a follow-up.`,
          action: () => {
            setActive('book');
            setCustomerName(contact.name);
            setCustomerEmail(contact.email);
          }
        });
      }
      if (/quote|pricing|estimate/i.test(latest.notes ?? '')) {
        items.push({
          contact,
          suggestion: 'Last notes mention pricing. Send a tailored quote and next steps.'
        });
      }
    });
    // Overdue tasks
    tasks.filter(t => !t.completed && isBefore(parseISO(t.dueIso), now)).forEach(t => {
      const contact = contacts.find(c => c.id === t.contactId);
      if (contact) {
        items.push({ contact, suggestion: `Task overdue: ${t.title}` });
      }
    });
    return items;
  }, [appointments, contacts, tasks]);

  function toggleTask(id: string) {
    const next = tasks.map(t => t.id === id ? { ...t, completed: !t.completed } : t);
    setTasks(next);
    saveTasks(next);
  }

  return (
    <div className="container">
      <header className="header">
        <h1>Appointments & CRM</h1>
        <div className="actions">
          <button onClick={exportAll}>Export</button>
          <label className="importLabel">
            Import
            <input type="file" accept="application/json" onChange={onImport} />
          </label>
        </div>
      </header>

      <nav className="tabs">
        <button className={active === 'book' ? 'active' : ''} onClick={() => setActive('book')}>Book</button>
        <button className={active === 'appointments' ? 'active' : ''} onClick={() => setActive('appointments')}>Appointments</button>
        <button className={active === 'contacts' ? 'active' : ''} onClick={() => setActive('contacts')}>Contacts</button>
        <button className={active === 'agent' ? 'active' : ''} onClick={() => setActive('agent')}>Agent</button>
      </nav>

      {active === 'book' && (
        <section className="card">
          <h2>Book an appointment</h2>
          <div className="grid">
            <label>
              <span>Date</span>
              <input type="date" value={selectedDate} onChange={e => setSelectedDate(e.target.value)} />
            </label>
            <label>
              <span>Duration (minutes)</span>
              <select value={durationMinutes} onChange={e => setDurationMinutes(Number(e.target.value))}>
                <option value={30}>30</option>
                <option value={60}>60</option>
                <option value={90}>90</option>
              </select>
            </label>
            <label>
              <span>Service</span>
              <select value={service} onChange={e => setService(e.target.value)}>
                <option>Consultation</option>
                <option>Onboarding</option>
                <option>Training</option>
                <option>Support</option>
              </select>
            </label>
          </div>

          <div className="slots">
            {availableSlots.length === 0 && <p>No free slots for this date.</p>}
            {availableSlots.map(slot => (
              <button
                key={slot.toISOString()}
                className={selectedSlot === slot.toISOString() ? 'slot active' : 'slot'}
                onClick={() => setSelectedSlot(slot.toISOString())}
              >
                {format(slot, 'p')}
              </button>
            ))}
          </div>

          <div className="grid">
            <label>
              <span>Name</span>
              <input value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Jane Doe" />
            </label>
            <label>
              <span>Email</span>
              <input value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} placeholder="jane@example.com" />
            </label>
            <label className="full">
              <span>Notes</span>
              <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Context for this meeting" />
            </label>
          </div>

          {message && <p className="message">{message}</p>}
          <button className="primary" onClick={handleBook}>Book appointment</button>
        </section>
      )}

      {active === 'appointments' && (
        <section className="card">
          <h2>Appointments</h2>
          <ul className="list">
            {appointments.length === 0 && <p>No appointments yet.</p>}
            {appointments.map(a => {
              const contact = contacts.find(c => c.id === a.contactId);
              return (
                <li key={a.id} className="row">
                  <div>
                    <div className="title">{format(parseISO(a.startIso), 'PPpp')} ? {a.service}</div>
                    <div className="sub">{contact ? `${contact.name} (${contact.email})` : 'Unknown contact'} ? {a.durationMinutes}m</div>
                    {a.notes && <div className="notes">{a.notes}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {active === 'contacts' && (
        <section className="card">
          <h2>Contacts</h2>
          <ul className="list">
            {contacts.length === 0 && <p>No contacts yet.</p>}
            {contacts.map(c => (
              <li key={c.id} className="row">
                <div>
                  <div className="title">{c.name}</div>
                  <div className="sub">{c.email}{c.phone ? ` ? ${c.phone}` : ''}</div>
                </div>
                <div>
                  <button onClick={() => {
                    setActive('book');
                    setCustomerName(c.name);
                    setCustomerEmail(c.email);
                  }}>Book</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {active === 'agent' && (
        <section className="card">
          <h2>Agent Suggestions</h2>
          <ul className="list">
            {suggestions.length === 0 && <p>No suggestions right now.</p>}
            {suggestions.map((s, i) => (
              <li key={i} className="row">
                <div>
                  <div className="title">{s.contact.name}</div>
                  <div className="sub">{s.contact.email}</div>
                  <div className="notes">{s.suggestion}</div>
                </div>
                {s.action && <div><button onClick={s.action}>Act</button></div>}
              </li>
            ))}
          </ul>

          <h3>Tasks</h3>
          <ul className="list">
            {tasks.length === 0 && <p>No tasks.</p>}
            {tasks.sort((a, b) => parseISO(a.dueIso).getTime() - parseISO(b.dueIso).getTime()).map(t => {
              const contact = contacts.find(c => c.id === t.contactId);
              return (
                <li key={t.id} className="row">
                  <label className="checkboxRow">
                    <input type="checkbox" checked={t.completed} onChange={() => toggleTask(t.id)} />
                    <span>
                      <span className="title">{t.title}</span>
                      <span className="sub">{format(parseISO(t.dueIso), 'PP')} ? {contact ? contact.name : 'Unknown'}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <footer className="footer">Data is stored in your browser. Use Export/Import to back up.</footer>
    </div>
  );
}
