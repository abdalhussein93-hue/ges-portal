'use strict';
/**
 * Checked edits to the Manpower page (used by tools/build-apps.js): [label, find, replacement].
 * The functions they call (GESLeave, mp...) are in src/domain/leave.js and public/shared/manpower.js.
 */
module.exports = [
  // ---------- leave starts only when an Admin confirms that the person left
  ['leave: state', 'if(s.vacationStart>t) return "planned";', 'if(s.vacationStart>t) return "planned";\n  if(!GESLeave.hasLeft(s)) return "waiting";   // an Admin must confirm that the person left'],
  ['leave: no automatic start', 'if(!s._vacStarted && s.vacationStart<=t){', 'if(!s._vacStarted && onLeaveToday(s)){'],
  ['leave: filter shows who is away now', 'if(vacFilter && !s.onVacation) continue;', 'if(vacFilter && !onLeaveToday(s)) continue;'],
  ['leave: staff list', `(s.onVacation?'<br><span class="vac-chip">🏖️ On Leave'+(s.vacationEnd?' · '+esc(s.vacationEnd):'')+'</span>':'')`, `(s.onVacation?'<br>'+mpLeaveChip(s):'')`],
  ['leave: staff card', `(s.onVacation?'<span style="background:#d0f0f7;color:#00838f;font-weight:700">🏖️ On Leave</span>':'')`, 'mpLeaveChip(s)'],
  ['leave: profile mark', `(s.onVacation?'<span class="badge" style="background:#00838f;color:#fff">🏖️ ON VACATION'+(s.vacationEnd?' · back '+esc(s.vacationEnd):'')+'</span>':'')`, 'mpLeaveChip(s)'],
  ['leave: profile details', `+(s.vacationNote?' · '+esc(s.vacationNote):'')+'</div></div>'; }`, `+(s.vacationNote?' · '+esc(s.vacationNote):'')+mpLeftBy(s)+'</div></div>'; }`],
  ['leave: profile button', 'if(s.onVacation){ vacBtn.innerHTML="↩️ End Vacation";', 'if(mpLeaveButton(vacBtn,s,id)){ /* booked, not away yet */ }\n  else if(s.onVacation){ vacBtn.innerHTML="↩️ End Vacation";'],
  ['leave: top bar count', 'if(planCount) items.push({n:planCount,l:"Planned Leave",s:"",p:true});', 'if(planCount) items.push({n:planCount,l:"Planned Leave",s:"",p:true});\n  if(waitCount) items.push({n:waitCount,l:"Confirm Departure",s:"",p:true});'],
  ['leave: top bar counter', 'vacCount=0, planCount=0, mainCount=0;', 'vacCount=0, planCount=0, waitCount=0, mainCount=0;'],
  ['leave: top bar counting', 'else if(vacState(s)==="planned") planCount++;', 'else if(vacState(s)==="planned") planCount++;\n    else if(vacState(s)==="waiting") waitCount++;'],
  ['leave: booking text', 'A future start date is saved as <em>Planned</em> and activates automatically on the day.', 'On the first day, an Admin must confirm that the person left. Until then they still count as working.'],
  ['leave: booking button', 'btnTxt=editing?"💾 Update Leave":"🏖️ Confirm Vacation";', 'btnTxt=editing?"💾 Update Leave":"🏖️ Book Vacation";'],
  ['leave: booking', 's.onVacation=true; s.vacationStart=st; s.vacationEnd=en; s.vacationNote=note;\n      var wasBooked=(s.onVacation && s.vacationStart);\n      var planned=st>today();',
    'var wasBooked=!!(s.onVacation && s.vacationStart);\n      mpBookLeave(s,st,en,note);\n      var planned=!onLeaveToday(s), waiting=vacState(s)==="waiting";'],
  ['leave: booking message', 'toast((planned?"Leave planned from "+st:"Vacation started")+(en?", last day "+en:"")+".","success");',
    'toast((waiting?"Leave booked. An Admin must confirm that the person left":planned?"Leave planned from "+st:"Leave updated")+(en?", last day "+en:"")+".","success"); if(waiting) mpAfterBooking(id);'],
  ['leave: cancelled booking', 's.onVacation=false; s.vacationStart=""; s.vacationEnd=""; s.vacationNote="";', 's.onVacation=false; s.vacationStart=""; s.vacationEnd=""; s.vacationNote=""; GESLeave.clear(s);'],
  ['leave: returned', 's.onVacation=false; s.lastReturnDate=d;', 's.onVacation=false; s.lastReturnDate=d; GESLeave.clear(s);'],
  ['leave: cancel asks only if away', 'if(s && s.onVacation && s.vacationStart && s.vacationStart<=today()){', 'if(s && onLeaveToday(s)){'],
  ['leave: cancel word', 'var word=(vacState(s)==="planned")?"planned leave":"leave booking";', 'var word=onLeaveToday(s)?"leave booking":"planned leave";'],
  // vacation plan
  ['plan: filter', '<option value="">All</option><option value="active">On leave now</option>', '<option value="">All</option><option value="waiting">Confirm departure</option><option value="active">On leave now</option>'],
  ['plan: confirm list', '<div class="filters-bar" style="margin-bottom:12px">\n      <div class="fg2"><label>Search</label><input type="text" id="vpSearch"', '<div id="vpWaiting"></div>\n    <div class="filters-bar" style="margin-bottom:12px">\n      <div class="fg2"><label>Search</label><input type="text" id="vpSearch"'],
  ['plan: legend', '<span><span style="display:inline-block;width:11px;height:11px;border-radius:3px;background:#5b9bd5"></span> Planned</span>',
    '<span><span style="display:inline-block;width:11px;height:11px;border-radius:3px;background:#5b9bd5"></span> Planned</span>\n      <span><span style="display:inline-block;width:11px;height:11px;border-radius:3px;background:#d97706"></span> Confirm departure</span>'],
  ['plan: cards', 'var cards=[["On leave now",nActive,"#00838f"],', 'mpRenderWaiting(all);\n  var cards=[["Confirm departure",all.filter(function(s){return vacState(s)==="waiting";}).length,"#d97706"],["On leave now",nActive,"#00838f"],'],
  ['plan: bar colour', '(v==="planned"?"vp-b-planned":"vp-b-overdue");', '(v==="planned"?"vp-b-planned":v==="waiting"?"vp-b-waiting":"vp-b-overdue");'],
  // timesheet: days up to today are worked until the departure is confirmed
  ['timesheet: booking', 'out.push({s:s.vacationStart,e:s.vacationEnd||"",open:true}); }', 'out.push({s:s.vacationStart,e:s.vacationEnd||"",open:true,waiting:vacState(s)==="waiting"}); }'],
  ['timesheet: day', '    var v=vac[i];\n    if(d>=v.s', '    var v=vac[i];\n    if(v.waiting && d<=today()) continue;\n    if(d>=v.s'],
  ['timesheet: not back (count)', 'return x.open && x.e && x.e<today() && x.e<m.end;', 'return x.open && !x.waiting && x.e && x.e<today() && x.e<m.end;'],
  ['timesheet: not back (list)', 'return x.open && x.e && x.e<today(); }); });', 'return x.open && !x.waiting && x.e && x.e<today(); }); });'],
  ['timesheet: remark', 'return x.s<=end && (!x.e || x.e>=start); });', 'return !x.waiting && x.s<=end && (!x.e || x.e>=start); });'],
  // Excel report
  ['report: state', 'var st=v.open?(v.s>t?"Planned":', 'var st=v.waiting?"Confirm departure":v.open?(v.s>t?"Planned":'],
  ['report: colour', '"Planned":["D6EAF8","1A5276"],"Overdue return"', '"Planned":["D6EAF8","1A5276"],"Confirm departure":["FDEBD0","935116"],"Overdue return"'],
  ['report: text', 'var info=l.state==="Planned"?', 'var info=l.state==="Confirm departure"?"not confirmed yet":l.state==="Planned"?'],
  ['report: calendar', 'st=l.state==="Planned"?"P":"V"; if(l.open &&', 'st=l.state==="Confirm departure"?(d>t?"P":null):l.state==="Planned"?"P":"V"; if(l.state!=="Confirm departure" && l.open &&'],

  // ---------- vacation due: a date is saved when it is finished, not while it is typed
  ['due: date box', `<input type="date" value="'+esc(s.vacationDue)+'" onchange="setDue('+s.id+',this.value)" style="font-weight:700;border:1px solid #cfd8e0;border-radius:5px;padding:3px 5px;font-size:12px;color:#1a3c5e" title="Click to change the due date">`, `'+mpDueBox(s)+'`],
  ['due: status', `'<td>'+lbl+'</td><td>'+act+'</td></tr>'`, `'<td class="mp-due-status">'+(mpDueProblem(s)||lbl)+'</td><td>'+act+'</td></tr>'`],
  ['due: row', `return '<tr'+(ds==="overdue"?`, `return '<tr data-due-row="'+s.id+'"'+(ds==="overdue"?`],

  // ---------- staff movement: newest first (the list and its exports)
  ['movement: order', 'return staff.filter(function(s){ return inMovement(s); });', 'return mpNewestFirst(staff.filter(function(s){ return inMovement(s); }));'],
  ['movement: date on each card', `flex-shrink:0">'+chip+'<span class="badge '`, `flex-shrink:0"><span class="mp-mv-date">📅 '+esc(mpDay(mpMoveDate(s))||"No date")+'</span>'+chip+'<span class="badge '`],
];