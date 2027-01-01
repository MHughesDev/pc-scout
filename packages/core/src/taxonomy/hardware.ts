/** Everything else the parts schema needs to talk about hardware precisely. */

export const MEMORY_TYPES = ['DDR5', 'DDR4', 'DDR3', 'DDR2', 'DDR', 'LPDDR5X', 'LPDDR5', 'LPDDR4X', 'LPDDR4', 'HBM'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export const MEMORY_FORM_FACTORS = ['DIMM', 'SODIMM', 'RDIMM', 'LRDIMM', 'UDIMM', 'CAMM2', 'CUDIMM', 'CSODIMM', 'MRDIMM', 'LPCAMM2'] as const;
export type MemoryFormFactor = (typeof MEMORY_FORM_FACTORS)[number];

export const STORAGE_MEDIA = ['nvme', 'ssd_sata', 'hdd', 'sas', 'optane', 'emmc', 'hybrid'] as const;
export type StorageMedia = (typeof STORAGE_MEDIA)[number];

export const STORAGE_FORM_FACTORS = ['M.2 2280', 'M.2 2230', 'M.2 2242', 'M.2 2260', 'M.2 22110', 'M.2 25110', 'E1.S', 'E1.L', 'E3.S', 'E3.L', '2.5"', '3.5"', 'U.2', 'U.3', 'mSATA', 'PCIe AIC'] as const;
export type StorageFormFactor = (typeof STORAGE_FORM_FACTORS)[number];

export const STORAGE_INTERFACES = ['PCIe 5.0 x4', 'PCIe 4.0 x4', 'PCIe 3.0 x4', 'SATA III', 'SAS 12Gb/s', 'SAS 6Gb/s', 'USB'] as const;

export const NAND_TYPES = ['SLC', 'MLC', 'TLC', 'QLC', '3D TLC', '3D QLC'] as const;

export const PSU_EFFICIENCY = ['80+ Titanium', '80+ Platinum', '80+ Gold', '80+ Silver', '80+ Bronze', '80+ White', 'None'] as const;
export type PsuEfficiency = (typeof PSU_EFFICIENCY)[number];

export const PSU_FORM_FACTORS = ['ATX', 'SFX', 'SFX-L', 'TFX', 'Flex ATX', 'CRPS', 'ATX12VO'] as const;

export const PSU_MODULARITY = ['Full', 'Semi', 'Non-modular'] as const;

export const MB_FORM_FACTORS = ['E-ATX', 'ATX', 'Micro-ATX', 'Mini-ITX', 'Mini-DTX', 'SSI-EEB', 'SSI-CEB', 'Proprietary'] as const;
export type MbFormFactor = (typeof MB_FORM_FACTORS)[number];

export const CASE_TYPES = ['Full tower', 'Mid tower', 'Mini tower', 'SFF / ITX', 'HTPC', 'Open frame', 'Rackmount', 'Desktop'] as const;

export const COOLER_TYPES = ['Air', 'AIO liquid', 'Custom loop', 'Passive', 'Low profile'] as const;

export const PANEL_TYPES = ['IPS', 'VA', 'TN', 'OLED', 'QD-OLED', 'Mini-LED', 'Nano IPS', 'Fast IPS', 'Fast VA'] as const;
export type PanelType = (typeof PANEL_TYPES)[number];

export const RESOLUTIONS = [
  { id: '1366x768', label: 'HD (1366×768)', width: 1366, height: 768 },
  { id: '1920x1080', label: 'FHD 1080p', width: 1920, height: 1080 },
  { id: '1920x1200', label: 'WUXGA 1200p', width: 1920, height: 1200 },
  { id: '2560x1080', label: 'UW-FHD', width: 2560, height: 1080 },
  { id: '2560x1440', label: 'QHD 1440p', width: 2560, height: 1440 },
  { id: '2560x1600', label: 'WQXGA', width: 2560, height: 1600 },
  { id: '3440x1440', label: 'UWQHD', width: 3440, height: 1440 },
  { id: '3840x1600', label: 'UW4K', width: 3840, height: 1600 },
  { id: '3840x2160', label: '4K UHD', width: 3840, height: 2160 },
  { id: '5120x1440', label: 'DQHD (Super ultrawide)', width: 5120, height: 1440 },
  { id: '5120x2880', label: '5K', width: 5120, height: 2880 },
  { id: '7680x4320', label: '8K', width: 7680, height: 4320 },
] as const;

export const OPERATING_SYSTEMS = [
  'Windows 11 Pro', 'Windows 11 Home', 'Windows 10 Pro', 'Windows 10 Home',
  'Windows Server', 'macOS', 'Linux', 'ChromeOS', 'FreeDOS / none', 'Other',
] as const;
export type OperatingSystem = (typeof OPERATING_SYSTEMS)[number];

/** Motherboard chipsets, used both as a facet and for socket inference. */
export const CHIPSETS: Record<string, { socket: string; brand: 'Intel' | 'AMD' }> = {
  X870E: { socket: 'AM5', brand: 'AMD' }, X870: { socket: 'AM5', brand: 'AMD' },
  X670E: { socket: 'AM5', brand: 'AMD' }, X670: { socket: 'AM5', brand: 'AMD' },
  B850: { socket: 'AM5', brand: 'AMD' }, B650E: { socket: 'AM5', brand: 'AMD' },
  B650: { socket: 'AM5', brand: 'AMD' }, A620: { socket: 'AM5', brand: 'AMD' },
  X570: { socket: 'AM4', brand: 'AMD' }, B550: { socket: 'AM4', brand: 'AMD' },
  B450: { socket: 'AM4', brand: 'AMD' }, X470: { socket: 'AM4', brand: 'AMD' },
  A520: { socket: 'AM4', brand: 'AMD' }, B350: { socket: 'AM4', brand: 'AMD' },
  X370: { socket: 'AM4', brand: 'AMD' }, A320: { socket: 'AM4', brand: 'AMD' },
  Z890: { socket: 'LGA1851', brand: 'Intel' }, B860: { socket: 'LGA1851', brand: 'Intel' },
  Z790: { socket: 'LGA1700', brand: 'Intel' }, Z690: { socket: 'LGA1700', brand: 'Intel' },
  B760: { socket: 'LGA1700', brand: 'Intel' }, B660: { socket: 'LGA1700', brand: 'Intel' },
  H770: { socket: 'LGA1700', brand: 'Intel' }, H670: { socket: 'LGA1700', brand: 'Intel' },
  H610: { socket: 'LGA1700', brand: 'Intel' },
  Z590: { socket: 'LGA1200', brand: 'Intel' }, Z490: { socket: 'LGA1200', brand: 'Intel' },
  B560: { socket: 'LGA1200', brand: 'Intel' }, B460: { socket: 'LGA1200', brand: 'Intel' },
  H510: { socket: 'LGA1200', brand: 'Intel' }, H410: { socket: 'LGA1200', brand: 'Intel' },
  Z390: { socket: 'LGA1151-2', brand: 'Intel' }, Z370: { socket: 'LGA1151-2', brand: 'Intel' },
  B365: { socket: 'LGA1151-2', brand: 'Intel' }, B360: { socket: 'LGA1151-2', brand: 'Intel' },
  H370: { socket: 'LGA1151-2', brand: 'Intel' }, H310: { socket: 'LGA1151-2', brand: 'Intel' },
  Z270: { socket: 'LGA1151', brand: 'Intel' }, Z170: { socket: 'LGA1151', brand: 'Intel' },
  B250: { socket: 'LGA1151', brand: 'Intel' }, B150: { socket: 'LGA1151', brand: 'Intel' },
  Z97: { socket: 'LGA1150', brand: 'Intel' }, Z87: { socket: 'LGA1150', brand: 'Intel' },
  Z77: { socket: 'LGA1155', brand: 'Intel' }, P67: { socket: 'LGA1155', brand: 'Intel' },
  X299: { socket: 'LGA2066', brand: 'Intel' }, X99: { socket: 'LGA2011-3', brand: 'Intel' },
  X79: { socket: 'LGA2011', brand: 'Intel' }, TRX40: { socket: 'sTRX4', brand: 'AMD' },
  WRX80: { socket: 'sWRX8', brand: 'AMD' }, TRX50: { socket: 'sTR5', brand: 'AMD' },
};

/** Keyboard switch families, for peripheral search. */
export const KEY_SWITCHES = [
  'Cherry MX Red', 'Cherry MX Brown', 'Cherry MX Blue', 'Cherry MX Silent Red', 'Cherry MX Speed',
  'Gateron Yellow', 'Gateron Red', 'Gateron Brown', 'Holy Panda', 'Boba U4T',
  'Kailh Box White', 'Razer Green', 'Razer Yellow', 'Romer-G', 'Topre', 'Hall effect / magnetic',
  'Optical', 'Membrane', 'Scissor',
] as const;

export const KEYBOARD_SIZES = ['Full size', '96% / 1800', 'TKL', '75%', '65%', '60%', '40%', 'Split / ergo', 'Numpad'] as const;

/** Common fault signatures for "buy it broken" searching. */
export const FAULT_TYPES = [
  { id: 'no_post', label: 'No POST / no boot', re: /\b(no\s*post|won'?t\s*post|doesn'?t\s*boot|no\s*boot|boot\s*loop|bootloop)\b/i },
  { id: 'no_power', label: 'No power', re: /\b(no\s*power|won'?t\s*(turn\s*on|power\s*on)|dead\s*(board|unit))\b/i },
  { id: 'no_display', label: 'No display / no video', re: /\b(no\s*(display|video|signal|image)|black\s*screen)\b/i },
  { id: 'artifacting', label: 'Artifacting GPU', re: /\b(artifact(s|ing)?|graphical\s*glitch)\b/i },
  { id: 'overheating', label: 'Overheating / thermal shutdown', re: /\b(overheat(s|ing)?|thermal\s*shutdown|runs\s*hot)\b/i },
  { id: 'water_damage', label: 'Liquid damage', re: /\b(water\s*damage|liquid\s*damage|spill)\b/i },
  { id: 'cracked_screen', label: 'Cracked screen', re: /\b(cracked?\s*(screen|lcd|display)|broken\s*screen)\b/i },
  { id: 'bad_battery', label: 'Battery dead', re: /\b(battery\s*(dead|bad|not\s*charging|swollen)|won'?t\s*(hold\s*)?charge)\b/i },
  { id: 'missing_parts', label: 'Missing parts', re: /\b(missing\s*(parts|ram|cpu|gpu|hdd|ssd|psu|drive)|no\s*(ram|hdd|ssd|os|cpu)\b|incomplete)\b/i },
  { id: 'untested', label: 'Untested / unknown', re: /\b(untested|unknown\s*(condition|fault)|not\s*tested|as[-\s]?is)\b/i },
  { id: 'bad_storage', label: 'Bad drive', re: /\b(bad\s*(hdd|ssd|drive|sectors)|drive\s*fail)\b/i },
  { id: 'fan_noise', label: 'Fan / noise fault', re: /\b(loud\s*fan|fan\s*(noise|rattle|fail)|grinding)\b/i },
] as const;
export type FaultTypeId = (typeof FAULT_TYPES)[number]['id'];

/** Things a whole-PC listing may or may not include. */
export const PC_INCLUDES = [
  { id: 'monitor', label: 'Monitor', re: /\b(with|incl(udes|uding)?|\+)\s*(a\s*)?(monitor|display|screen)\b|\bmonitor\s*(included|bundle)\b/i },
  { id: 'peripherals', label: 'Keyboard & mouse', re: /\b(keyboard\s*(and|&|\+)\s*mouse|kb\s*\+?\s*mouse|peripherals\s*included)\b/i },
  { id: 'wifi', label: 'Wi-Fi', re: /\b(wi-?fi\s*[67]?|wireless\s*(card|adapter|ac|ax))\b/i },
  { id: 'bluetooth', label: 'Bluetooth', re: /\bbluetooth\b/i },
  { id: 'optical', label: 'Optical drive', re: /\b(dvd|blu-?ray|optical)\s*(drive|rw|writer)\b/i },
  { id: 'os_licence', label: 'OS licence', re: /\b(windows\s*(10|11)\s*(pro|home)?\s*(installed|licen[cs]ed?|activated|coa)|genuine\s*windows|os\s*included)\b/i },
  { id: 'warranty', label: 'Warranty', re: /\b(warranty|guarantee)\b/i },
  { id: 'rgb', label: 'RGB lighting', re: /\brgb\b/i },
] as const;
export type PcIncludeId = (typeof PC_INCLUDES)[number]['id'];

/** Listing-level red flags worth surfacing. */
export const LISTING_FLAG_PATTERNS = [
  { id: 'lot', label: 'Lot / multiple units', re: /\b(lot\s*of\s*\d+|\d+\s*x\s*(pcs?|units?|computers?)|bulk\s*lot|pallet|job\s*lot|wholesale)\b/i },
  { id: 'bundle', label: 'Bundle', re: /\b(bundle|combo|kit\s*with|package\s*deal)\b/i },
  { id: 'parts_only', label: 'Parts only', re: /\b(for\s*parts|parts\s*only|spares?\s*(or|\/)\s*repair)\b/i },
  { id: 'mining', label: 'Ex-mining', re: /\b(mining|mined\s*on|ex[-\s]?mining|hash\s*rate)\b/i },
  { id: 'no_gpu', label: 'No GPU', re: /\b(no\s*(gpu|graphics\s*card|video\s*card)|without\s*gpu|gpu\s*not\s*included)\b/i },
  { id: 'no_storage', label: 'No storage', re: /\b(no\s*(hdd|ssd|drive|storage)|drive\s*(removed|not\s*included)|wiped\s*no\s*drive)\b/i },
  { id: 'no_ram', label: 'No RAM', re: /\b(no\s*ram|ram\s*not\s*included|without\s*memory)\b/i },
  { id: 'shell_only', label: 'Shell / barebones only', re: /\b(shell\s*only|barebone|chassis\s*only|case\s*only|empty\s*case)\b/i },
  { id: 'preorder', label: 'Pre-order', re: /\b(pre[-\s]?order|backorder|coming\s*soon)\b/i },
  { id: 'digital', label: 'Digital / key only', re: /\b(digital\s*(key|code|download)|key\s*only|licen[cs]e\s*key)\b/i },
  { id: 'replica', label: 'Replica / fake risk', re: /\b(replica|clone|copy\s*of|not\s*genuine|compatible\s*with)\b/i },
] as const;
export type ListingFlagId = (typeof LISTING_FLAG_PATTERNS)[number]['id'];
