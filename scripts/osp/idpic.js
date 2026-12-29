(async () => {
  const canvas = document.createElement("canvas").getContext("2d");
  const picture = async (type, data, colorSpaceConversion) => {
    const blob = await (await fetch(`data:image/${type};base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob, {colorSpaceConversion});
    canvas.resetTransform();
    canvas.drawImage(bitmap, 0, 0);
    return [bitmap.width, bitmap.height, ...canvas.getImageData(0, 0, bitmap.width, bitmap.height).data];
  };
  return { png: await picture("png", "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAABGNJQ1AMDQABbgPj7wAAAD9JREFUeNoBNADL/wFm25tPhRcLyA48RBAAlN2qIfnvuAH+X5vqARL3KKQzZhpTsevmhAFhI6YPzURPX1ML8fVNJBcY9DOp1QAAAABJRU5ErkJggg==", "default"), jxl: await picture("jxl", "/wpHBkAWiAYADAGRVB8AgAqVUcYNXs71fPmhw2LaxnWGttq2sIQx8YyDhYQT8OaDWs0T3+7vyZf2NTdFYSYLAKiEEtPNdhp/xQbgUsgN", "none") };
})()
