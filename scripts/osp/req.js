(async()=>{
  const names=o=>Object.getOwnPropertyNames(o).sort();
  return {request:names(Request.prototype),response:names(Response.prototype),ua:navigator.userAgent};
})()
