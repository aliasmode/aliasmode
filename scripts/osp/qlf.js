(async()=>{const l=await queryLocalFonts();return{n:l.length,all:l.map(f=>[f.family,f.fullName,f.postscriptName,f.style].join('|'))}})()
