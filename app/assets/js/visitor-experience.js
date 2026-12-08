"use strict";
// Developer preview: the original visitor gate is not part of this public local build.
window.MyfntVisitorTrial=Object.freeze({isActive:()=>false,usage:domain=>window.MyfntRepositories?.[domain==='payments'?'payments':'bookings']?.all?.()?.length||0,limit:()=>Infinity,remaining:()=>Infinity,canCreate:()=>true,show:()=>false,showExpired:()=>false});
