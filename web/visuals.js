const paths = {
  billing:'M3 6h18v13H3z M3 10h18 M6 15h4 M15 15h3',
  planning:'M3 4v16h18 M6 14l5-5 4 3 6-7 M16 5h5v5',
  operations:'M2 12h5l3-8 4 16 3-8h5 M3 6V3h4 M21 18v3h-4',
  devices:'M5 3h14v18H5z M5 10h14 M8 6v1 M8 13v3 M7 21v1 M17 21v1',
  hardware:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3 M15 2v3 M9 19v3 M15 19v3 M2 9h3 M2 15h3 M19 9h3 M19 15h3',
  sensors:'M3 17h18v4H3z M12 14v-2 M8 10a6 6 0 0 1 8 0 M4 7a11 11 0 0 1 16 0',
  terminal:'M6 2h12v17H6z M9 22h6 M9 15h6',
  globe:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M3 12h18 M12 3q-8 9 0 18 8-9 0-18',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  tap:'M3 9q2 3 0 6M7 7q3 5 0 10M11 5q4 7 0 14M15 3q6 9 0 18',
  clock:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2',
  pin:'M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13M12 6a3 3 0 1 0 .01 6 3 3 0 0 0-.01-6',
  company:'M3 21h18M5 21V3h10v18M15 9h5v12M8 7h1m2 0h1M8 11h1m2 0h1M9 21v-5h2v5',
  home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  sales:'M5 3l2 1 2-1 3 1 3-1 2 1 2-1v18l-2-1-2 1-3-1-3 1-2-1-2 1z M9 9h6M9 13h6',
  stock:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5',
  issues:'M12 3a9 9 0 1 0 .01 0M12 8v5M12 16v.2',
  shop:'M4 10v10h16V10M2 9l2-6h16l2 6q-2.5 5-5 0-2.5 5-5 0-2.5 5-5 0-2.5 5-5 0M9 20v-6h6v6',
  demo:'M5 3H3v4M19 3h2v4M5 21H3v-4M19 21h2v-4M3 12h18 M8 8v1m4-1v1m4-1v1M8 15v1m4-1v1m4-1v1',
  ticket:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M14 6v2m0 3v2m0 3v2',
  bag:'M4 7h16l1 14H3z M9 10V6a3 3 0 0 1 6 0v4',
  euro:'M19 6a8 9 0 1 0 0 12M3 10h11m-11 4h10',
  payments:'M2 5h20v14H2z M2 10h20M6 15h3',
  card:'M2 5h20v14H2z M2 10h20M6 15h3',
  calendar:'M4 5h16v16H4z M8 3v4m8-4v4M4 10h16',
  down:'M6 9l6 6 6-6', close:'M6 6l12 12M18 6L6 18', plus:'M5 12h14M12 5v14', minus:'M5 12h14',
  help:'M12 3a9 9 0 1 0 .01 0M9 9a3 3 0 1 1 4 3q-1 .4-1 2M12 17v.1',
  check:'M5 12l5 5L20 6', menu:'M4 6h16M4 12h16M4 18h16',
  edit:'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
  play:'M7 4l13 8-13 8z', search:'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M16 16l5 5',
  print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6z',
  bell:'M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0'
};

function icon(name, size=20) {
  return `<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

// Small original packaging illustrations used consistently across the catalogue.
function art(kind) {
  const colors = {juice:['#ffa216','#ffedb9','#448747'],water:['#aedcf7','#effaff','#2878d6'],
    sparkling:['#64c1a8','#d6f7ed','#107c72'],coffee:['#95623d','#ecd7b5','#43271f']};
  const [base, light, cap] = colors[kind] || colors.water;
  let shape;
  if (colors[kind]) {
    shape = `<path fill="${base}" d="M25 10h14v6q6 5 6 11v28q0 5-5 5H24q-5 0-5-5V27q0-6 6-11z"/>
      <rect x="24" y="5" width="16" height="8" rx="2" fill="${cap}"/>
      <path d="M23 27q1-5 4-8M23 51v5" stroke="white" opacity=".7" stroke-width="3" stroke-linecap="round"/>
      <path fill="${light}" d="M19 28h26v19H19z"/>
      <circle fill="${cap}" cx="32" cy="37" r="6"/>
      <path d="M28 38q3-5 8-3-4 6-8 3" fill="white"/>`;
  } else if (kind==='sandwich') {
    shape = '<path fill="#c7772e" d="M6 47L33 9l24 31 1 10-40 7z"/><path fill="#f2bc71" d="M6 46l27-37 13 3 12 33-40 7z"/><path d="M13 46l20-31 16 26z" fill="#fff0cb"/><path d="M16 49l42-6v8l-40 6" fill="#89ad41"/><path d="M18 53l40-6" stroke="#dc5434" stroke-width="3"/><path d="M18 57l40-6" stroke="#ffc266" stroke-width="5"/><path d="M12 38l9-13 17 29-11 2z" fill="#ba7739"/>';
  } else if (kind==='salad') {
    shape='<circle cx="23" cy="30" r="13" fill="#79ac41"/><circle cx="39" cy="27" r="14" fill="#9acc58"/><circle cx="31" cy="28" r="7" fill="#ff6850"/><path d="M4 33h56l-10 21H14z" fill="#dfb883"/><path d="M6 36h52" stroke="white" stroke-width="4"/>';
  } else {
    const color = ({chips:'#f3a322',chocolate:'#522739',bar:'#36a991',box:'#6661dd'})[kind];
    shape = `<g transform="rotate(10 32 32)"><path d="M14 7h36l-2 10v31l2 9H14l2-9V17z" fill="${color}"/>
      <path d="M16 12h32m-32 40h32" stroke="#ffffff70" stroke-width="2"/>
      <circle cx="32" cy="32" r="12" fill="#fff0cf"/>
      <path d="M25 31h14m-11 4h8" stroke="${color}" stroke-width="3"/></g>`;
  }
  return `<svg class="art" viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="32" cy="59" rx="18" ry="3" fill="#20274614"/>${shape}</svg>`;
}

function line(values, w, h, max, offset=0) {
  const dy = h / Math.max(1,max);
  const dx = w / (values.length-1);
  let d = 'M0 '+(h-values[0]*dy+offset);
  values.slice(1).forEach((value,i) => {
    const x = (i+.5)*dx;
    const y = h-value*dy+offset;
    d += ` C${x} ${h-values[i]*dy+offset} ${x} ${y} ${(i+1)*dx} ${y}`;
  });
  return d;
}

function spark(values, id) {
  const min = Math.min(...values)*.85;
  const path = line(values.map(x => x-min),92,34,Math.max(...values)-min,3);
  return `<svg class="spark" viewBox="0 0 92 42" aria-hidden="true">
    <defs><linearGradient id="sp${id}" x2="0" y2="100%"><stop stop-color="currentColor" stop-opacity=".23"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <path d="${path} L92 42 H0Z" fill="url(#sp${id})"/>
    <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>`;
}
