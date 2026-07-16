if (typeof global.File === 'undefined') {
  global.File = class File {
    constructor(parts, filename, options = {}) {
      this.parts = parts;
      this.name = filename;
      this.type = options.type || '';
      this.lastModified = options.lastModified || Date.now();
    }
  };
}
