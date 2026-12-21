import AppKit
import Foundation

// The two folded pieces of the editor's V / play mark, at the macOS optical size.
let url = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
func rgb(_ code: Int, alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((code >> 16) & 255) / 255, green: CGFloat((code >> 8) & 255) / 255, blue: CGFloat(code & 255) / 255, alpha: alpha)
}
func polygon(_ xy: [(CGFloat, CGFloat)]) -> NSBezierPath {
    let shape = NSBezierPath()
    for (i,p) in xy.enumerated() {
        let point = NSPoint(x: 512+(p.0-20)*21.55, y: 512-(p.1-20)*21.55)
        if i==0 { shape.move(to: point) } else { shape.line(to: point) }
    }
    shape.close()
    return shape
}
func render(_ n: Int) -> Data {
    let rep=NSBitmapImageRep(bitmapDataPlanes: nil,pixelsWide:n,pixelsHigh:n,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    let g=NSGraphicsContext(bitmapImageRep:rep)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current=g
    let ctx=g.cgContext
    ctx.scaleBy(x:CGFloat(n)/1024,y:CGFloat(n)/1024)
    let plate=NSBezierPath()
    plate.move(to: NSPoint(x:403,y:924))
    plate.line(to: NSPoint(x:621,y:924))
    func corner(_ dx:CGFloat,_ dy:CGFloat,_ x:CGFloat,_ y:CGFloat) {
        let render:(CGFloat,CGFloat)->NSPoint = { a,b in NSPoint(x:x+a*dx-b*dy,y:y+a*dy+b*dx) }
        plate.curve(to:render(246,-57),controlPoint1:render(142,0),controlPoint2:render(204,-15))
        plate.curve(to:render(303,-303),controlPoint1:render(288,-99),controlPoint2:render(303,-161))
        plate.line(to:render(303,-521))
    }
    corner(1,0,621,924)
    corner(0,-1,924,403)
    corner(-1,0,403,100)
    corner(0,1,100,621)
    plate.close()
    ctx.saveGState()
    ctx.setShadow(offset:CGSize(width:0,height:-12),blur:30,color:rgb(0x110731,alpha:0.30).cgColor)
    rgb(0x5737cc).setFill()
    plate.fill()
    ctx.restoreGState()
    NSGradient(colors:[rgb(0x917cfe),rgb(0x7054f2),rgb(0x5034d8)])!.draw(in:plate,angle: -64)
    ctx.saveGState()
    plate.addClip()
    rgb(0xffffff,alpha:0.24).setStroke()
    plate.lineWidth=9
    plate.stroke()
    ctx.restoreGState()
    let left=polygon([(7.5,11),(14,11),(21.2,24.4),(17.7,31)])
    let right=polygon([(18.4,10.5),(33.5,20),(18.4,29.5),(23.4,20)])
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width:0,height:-7),blur:18,color:rgb(0x251668,alpha:0.25).cgColor)
    rgb(0xefebff).setFill()
    right.fill()
    left.fill()
    ctx.restoreGState()
    NSGradient(starting:rgb(0xf3efff),ending:rgb(0xcac1ff))!.draw(in:right,angle:-90)
    rgb(0xffffff).setFill()
    left.fill()
    g.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using:.png,properties:[:])!
}
for n in [16,32,128,256,512] {
    for scale in [1,2] {
        let name = "icon_\(n)x\(n)" + (scale==2 ? "@2x" : "") + ".png"
        try render(n*scale).write(to:url.appendingPathComponent(name))
    }
}
