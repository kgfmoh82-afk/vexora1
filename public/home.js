var d=document.getElementById('demo');
for(var i=0;i<8;i++){var s=document.createElement('div');s.className='stamp'+(i<5?' on':'')+(i==7?' gift':'');s.textContent=i==7?'★':'✂';d.appendChild(s)}

if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js');
