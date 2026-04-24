import { Project, SyntaxKind, Node } from 'ts-morph';
import prisma from '../db/client';
import { dbCache } from '../db/cache';

export async function ingestCallGraph(filePath: string, project: Project) {
  const sourceFile = project.getSourceFile(filePath);
  if (!sourceFile) return;

  const fileId = dbCache.getFileId(filePath);
  if (!fileId) return;

  // Clear stale Call records originating from functions in this file
  const funcs = await prisma.function.findMany({ where: { fileId }, select: { id: true } });
  const funcIds = funcs.map((f: { id: string }) => f.id);
  if (funcIds.length > 0) {
    await prisma.call.deleteMany({ where: { fromId: { in: funcIds } } });
  }

  const allFuncs = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.ArrowFunction),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.FunctionExpression),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.MethodDeclaration)
  ];

  for (const fn of allFuncs) {
    let fnName = '<unknown>';
    
    if (Node.isFunctionDeclaration(fn) || Node.isFunctionExpression(fn)) {
      fnName = fn.getName() || `anonymous_line_${fn.getStartLineNumber()}`;
      if (!fn.getName()) {
         const parent = fn.getParent();
         if (Node.isVariableDeclaration(parent) || Node.isPropertyAssignment(parent)) {
           fnName = (parent as any).getName();
         }
      }
    } else if (Node.isArrowFunction(fn)) {
      fnName = `anonymous_line_${fn.getStartLineNumber()}`;
      const parent = fn.getParent();
      if (Node.isVariableDeclaration(parent) || Node.isPropertyAssignment(parent) || Node.isPropertyDeclaration(parent)) {
        fnName = (parent as any).getName();
      }
    } else if (Node.isMethodDeclaration(fn)) {
      let parentName = '<unknown>';
      const parent = fn.getParent();
      if (Node.isClassDeclaration(parent)) {
        parentName = parent.getName() ?? '<anonymous_class>';
      } else if (Node.isObjectLiteralExpression(parent)) {
        parentName = '<object>';
      }
      fnName = `${parentName}.${fn.getName()}`;
    }

    const fromId = dbCache.getFunctionId(filePath, fnName);
    if (!fromId) continue;

    let body: any = fn;
    if (Node.isFunctionDeclaration(fn) || Node.isFunctionExpression(fn) || Node.isMethodDeclaration(fn)) {
      body = fn.getBody() || fn;
    }

    const calls = body.getDescendantsOfKind(SyntaxKind.CallExpression);
    for (const callNode of calls) {
      let toId = null;
      let toName = callNode.getExpression().getText();

      try {
        const symbol = callNode.getExpression().getSymbol();
        if (symbol) {
          const declarations = symbol.getDeclarations();
          if (declarations && declarations.length > 0) {
            const decl = declarations[0];
            const targetFilePath = decl.getSourceFile().getFilePath();
            
            let targetName = symbol.getName();
            
            if (Node.isMethodDeclaration(decl)) {
              const parent = decl.getParent();
              if (Node.isClassDeclaration(parent)) {
                targetName = `${parent.getName() ?? '<anonymous_class>'}.${targetName}`;
              }
            }

            const resolvedToId = dbCache.getFunctionId(targetFilePath, targetName);
            if (resolvedToId) {
              toId = resolvedToId;
            }
          }
        }
      } catch (err) {
        // Fallback handled via initialization
      }

      await prisma.call.create({
        data: {
          fromId,
          toId,
          toName: toId ? null : toName
        }
      });
    }
  }
}
