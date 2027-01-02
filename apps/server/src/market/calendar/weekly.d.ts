// Narrow contract for the JavaScript PC-79 reader.
declare module '*/weekly-index/index.mjs' {
  export function weeklyPages(input:{folder:string|null;limit:number}):Iterable<{
    backfill:string[];rows:Array<{week:string;reason:string|null;selected:string|null;
      from:string;revision:string;status:string;observations:number;missingDays:number}>;
  }>;
}
declare module '*/release.mjs' {
  export function weekOf(monday:number):string;
}
